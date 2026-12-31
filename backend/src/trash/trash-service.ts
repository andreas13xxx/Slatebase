// TrashService — Soft-delete operations with atomic index updates

import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { ITrashService, TrashEntry, TrashIndex } from './types.js'
import { TrashNotFoundError, TrashRestoreError } from './errors.js'
import { isNodeError } from '../shared/fs-utils.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { writeJsonFileAtomic } from '../shared/json-file-store.js'
import { isGitMetadataPath } from '../vault/index.js'

/**
 * Resolves a vault ID to its data directory path.
 */
export type VaultPathResolver = (vaultId: string) => string

/**
 * TrashService manages soft-delete operations.
 * Files are moved to `.slatebase/trash/<uniqueId>/` and metadata is tracked in `_index.json`.
 * All index updates are atomic (temp file → rename).
 */
export class TrashService implements ITrashService {
  /** Trash directory path relative to vault root. */
  private static readonly TRASH_DIR = path.join('.slatebase', 'trash')

  /**
   * Serializes all trash mutations (move/restore/delete/purge) per vault.
   * Without this, the periodic cleanup job's `purgeExpired` could run
   * concurrently with a user's `restore`/`moveToTrash`/`deletePermanently`
   * on the same vault: both would read the same `_index.json` snapshot,
   * and — worse — `purgeExpired` could `rm` an entry's directory while
   * `restore` is mid-move out of it. Keying the lock by `trashDir` means
   * different vaults never block each other.
   */
  private readonly locks = new KeyedMutex()

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {}

  /**
   * Moves a file or folder into the `.slatebase/trash/` directory and records metadata.
   * The file is stored under `.slatebase/trash/<uniqueId>/<originalFilename>`.
   */
  async moveToTrash(vaultId: string, relativePath: string): Promise<TrashEntry> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)

    return this.locks.runExclusive(trashDir, async () => {
      const entryId = crypto.randomBytes(6).toString('hex')

      // 1. Ensure .slatebase/trash/ directory exists
      await fs.mkdir(trashDir, { recursive: true })

      // 2. Create entry subdirectory
      const entryDir = path.join(trashDir, entryId)
      await fs.mkdir(entryDir)

      // 3-4. Move the file into its entry directory. On failure the (still empty) entry
      // directory is removed again, so a failed delete leaves no orphan behind.
      const sourcePath = path.join(vaultDir, relativePath)
      const fileName = path.basename(relativePath)
      const destPath = path.join(entryDir, fileName)
      let isDirectory: boolean
      try {
        const stat = await fs.stat(sourcePath)
        isDirectory = stat.isDirectory()
        await fs.rename(sourcePath, destPath)
      } catch (error) {
        await fs.rm(entryDir, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }

      // 5. Create entry metadata
      const entry: TrashEntry = {
        id: entryId,
        originalPath: relativePath,
        deletedAt: new Date().toISOString(),
        isDirectory,
      }

      // 6. Update _index.json atomically. If that fails the file would sit in the trash
      // without an index entry (invisible, never purged): put it back where it was.
      try {
        await this.updateIndex(trashDir, (index) => {
          index.entries.push(entry)
        })
      } catch (error) {
        try {
          // shortcut: this rename can replace a file created at sourcePath in the meantime (the file API
          // does not take the trash lock); needs a no-clobber move if that window ever matters.
          await fs.rename(destPath, sourcePath)
          await fs.rm(entryDir, { recursive: true, force: true })
        } catch (rollbackError) {
          this.logger.error('Trash index write failed and the file could not be put back', {
            vaultId, path: relativePath, entryId,
            error: rollbackError instanceof Error ? rollbackError.message : String(rollbackError),
          })
        }
        throw error
      }

      this.logger.info('Moved to trash', { vaultId, path: relativePath, entryId })
      return entry
    })
  }

  /**
   * Adds a trash entry for a file that is already gone from disk (e.g. deleted by a
   * git merge), from its previous content. Same layout as {@link moveToTrash}:
   * `.slatebase/trash/<uniqueId>/<originalFilename>`, so `restore()` works unchanged.
   */
  async addFromContent(vaultId: string, relativePath: string, content: Buffer): Promise<TrashEntry> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)

    return this.locks.runExclusive(trashDir, async () => {
      const entryId = crypto.randomBytes(6).toString('hex')
      const entryDir = path.join(trashDir, entryId)
      await fs.mkdir(entryDir, { recursive: true })

      // Atomic: temp -> rename, so a crash never leaves a half-written trash file.
      const destPath = path.join(entryDir, path.basename(relativePath))
      const tmpPath = `${destPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
      await fs.writeFile(tmpPath, content)
      await fs.rename(tmpPath, destPath)

      const entry: TrashEntry = {
        id: entryId,
        originalPath: relativePath,
        deletedAt: new Date().toISOString(),
        isDirectory: false,
      }
      await this.updateIndex(trashDir, (index) => {
        index.entries.push(entry)
      })

      this.logger.info('Added to trash from content', { vaultId, path: relativePath, entryId })
      return entry
    })
  }

  /**
   * Lists all trash entries for a vault, sorted by `deletedAt` descending.
   */
  async listTrash(vaultId: string): Promise<TrashEntry[]> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)
    const index = await this.readIndex(trashDir)

    return index.entries.sort(
      (a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime(),
    )
  }

  /**
   * Restores a file from trash to its original path.
   * Creates missing parent directories automatically.
   * Appends suffix (`-restored`, `-restored-2`, ..., `-restored-99`) if path is occupied.
   */
  async restore(vaultId: string, entryId: string): Promise<{ restoredPath: string }> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)

    return this.locks.runExclusive(trashDir, async () => {
      const index = await this.readIndex(trashDir)

      const entry = index.entries.find((e) => e.id === entryId)
      if (!entry || !isValidEntryId(entry.id)) {
        throw new TrashNotFoundError(entryId)
      }

      // `_index.json` sits in the vault and is writable through the file API, so
      // `originalPath` is untrusted: it must neither leave the vault nor reach `.git`.
      const root = path.resolve(vaultDir)
      const resolvedOriginal = path.resolve(root, entry.originalPath)
      if (!resolvedOriginal.startsWith(root + path.sep) || isGitMetadataPath(path.relative(root, resolvedOriginal))) {
        throw new TrashRestoreError(entryId, 'Invalid original path')
      }

      // Determine source path in .trash/
      const fileName = path.basename(entry.originalPath)
      const entryDir = path.join(trashDir, entryId)
      const sourcePath = path.join(entryDir, fileName)

      // Determine restore target path (with suffix if occupied)
      const restoredPath = await this.findAvailablePath(vaultDir, entry.originalPath, entryId)
      const absoluteRestorePath = path.join(vaultDir, restoredPath)

      try {
        // Create missing parent directories
        const parentDir = path.dirname(absoluteRestorePath)
        await fs.mkdir(parentDir, { recursive: true })

        // Move file back to original (or suffixed) location
        await fs.rename(sourcePath, absoluteRestorePath)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new TrashRestoreError(entryId, message)
      }

      // The file is back. A leftover entry directory must not fail the restore (the index entry
      // would stay and every retry would fail with ENOENT); it is empty and harmless.
      await fs.rm(entryDir, { recursive: true, force: true }).catch((error: unknown) => {
        this.logger.warn('Trash entry directory could not be removed after restore', {
          vaultId, entryId, error: error instanceof Error ? error.message : String(error),
        })
      })

      // Remove entry from index atomically
      await this.updateIndex(trashDir, (idx) => {
        idx.entries = idx.entries.filter((e) => e.id !== entryId)
      })

      this.logger.info('Restored from trash', { vaultId, entryId, restoredPath })
      return { restoredPath }
    })
  }

  /**
   * Permanently deletes a trash entry and its associated files.
   */
  async deletePermanently(vaultId: string, entryId: string): Promise<void> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)

    return this.locks.runExclusive(trashDir, async () => {
      const index = await this.readIndex(trashDir)

      const entry = index.entries.find((e) => e.id === entryId)
      if (!entry || !isValidEntryId(entry.id)) {
        throw new TrashNotFoundError(entryId)
      }

      // Remove the entry directory and its contents
      const entryDir = path.join(trashDir, entryId)
      await fs.rm(entryDir, { recursive: true, force: true })

      // Remove entry from index atomically
      await this.updateIndex(trashDir, (idx) => {
        idx.entries = idx.entries.filter((e) => e.id !== entryId)
      })

      this.logger.info('Permanently deleted from trash', { vaultId, entryId })
    })
  }

  /**
   * Removes entries older than `retentionDays` and returns the number purged.
   */
  async purgeExpired(vaultId: string, retentionDays: number): Promise<number> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const trashDir = path.join(vaultDir, TrashService.TRASH_DIR)

    return this.locks.runExclusive(trashDir, async () => {
      const index = await this.readIndex(trashDir)

      if (index.entries.length === 0) {
        return 0
      }

      const now = Date.now()
      const retentionMs = retentionDays * 24 * 60 * 60 * 1000
      const expiredIds: string[] = []

      for (const entry of index.entries) {
        const deletedAt = new Date(entry.deletedAt).getTime()
        if (now - deletedAt > retentionMs) {
          expiredIds.push(entry.id)
        }
      }

      if (expiredIds.length === 0) {
        return 0
      }

      // Remove expired entry directories (isolated per entry — one failure doesn't stop others).
      // Only entries whose directory is really gone leave the index; a failed one stays for the
      // next run instead of becoming an untracked orphan.
      const removedIds: string[] = []
      for (const id of expiredIds) {
        try {
          await fs.rm(path.join(trashDir, id), { recursive: true, force: true })
          removedIds.push(id)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          this.logger.error('Failed to purge trash entry', { vaultId, entryId: id, error: message })
        }
      }

      if (removedIds.length === 0) {
        return 0
      }

      // Remove purged entries from index atomically
      await this.updateIndex(trashDir, (idx) => {
        idx.entries = idx.entries.filter((e) => !removedIds.includes(e.id))
      })

      this.logger.info('Purged expired trash entries', { vaultId, count: removedIds.length })
      return removedIds.length
    })
  }

  /**
   * Permanently deletes a file immediately (when retentionDays is 0).
   * Does not move to .slatebase/trash/, simply removes from disk.
   */
  async deleteImmediately(vaultId: string, relativePath: string): Promise<void> {
    const vaultDir = this.resolveVaultPath(vaultId)
    const filePath = path.join(vaultDir, relativePath)

    await fs.rm(filePath, { recursive: true, force: true })

    this.logger.info('Permanently deleted immediately', { vaultId, path: relativePath })
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  /**
   * Reads the `_index.json` file from the trash directory.
   * Returns an empty index if the file doesn't exist.
   */
  private async readIndex(trashDir: string): Promise<TrashIndex> {
    const indexPath = path.join(trashDir, '_index.json')

    try {
      const raw = await fs.readFile(indexPath, 'utf-8')
      const data: unknown = JSON.parse(raw)
      if (data && typeof data === 'object' && 'entries' in data && Array.isArray((data as TrashIndex).entries)) {
        const index = data as TrashIndex
        // The index is writable through the vault: rows whose id cannot be one of ours are dropped
        // (in memory; the next index write persists it) instead of becoming rows nobody can remove.
        const valid = index.entries.filter((e) => isValidEntryId(e?.id))
        if (valid.length !== index.entries.length) {
          this.logger.warn('Trash index rows with an invalid entry id are ignored', { indexPath, dropped: index.entries.length - valid.length })
        }
        return { ...index, entries: valid }
      }
      return { entries: [] }
    } catch (error: unknown) {
      if (isNodeError(error) && error.code === 'ENOENT') {
        return { entries: [] }
      }
      throw error
    }
  }

  /**
   * Atomically updates the `_index.json` file.
   * Reads current index, applies the updater function, writes to temp file, renames.
   * Callers must already hold `this.locks` for `trashDir` — this alone does not
   * serialize concurrent calls.
   */
  private async updateIndex(trashDir: string, updater: (index: TrashIndex) => void): Promise<void> {
    const indexPath = path.join(trashDir, '_index.json')
    const index = await this.readIndex(trashDir)
    updater(index)
    await writeJsonFileAtomic(indexPath, index)
  }

  /**
   * Finds an available path for restoration.
   * If the original path is free, returns it.
   * Otherwise appends `-restored`, `-restored-2`, ..., `-restored-99` before the extension.
   */
  private async findAvailablePath(vaultDir: string, originalPath: string, entryId: string): Promise<string> {
    const absolutePath = path.join(vaultDir, originalPath)

    if (!(await this.pathExists(absolutePath))) {
      return originalPath
    }

    const ext = path.extname(originalPath)
    const base = originalPath.slice(0, originalPath.length - ext.length)

    // Try -restored first
    const restoredPath = `${base}-restored${ext}`
    if (!(await this.pathExists(path.join(vaultDir, restoredPath)))) {
      return restoredPath
    }

    // Try -restored-2 through -restored-99
    for (let i = 2; i <= 99; i++) {
      const suffixedPath = `${base}-restored-${i}${ext}`
      if (!(await this.pathExists(path.join(vaultDir, suffixedPath)))) {
        return suffixedPath
      }
    }

    // Exhausted all suffixes: never overwrite a live file (rename would replace it silently).
    throw new TrashRestoreError(entryId, `No free restore path for ${originalPath} (-restored to -restored-99 are taken)`)
  }

  /**
   * Checks if a path exists on the filesystem.
   */
  private async pathExists(absolutePath: string): Promise<boolean> {
    try {
      await fs.access(absolutePath)
      return true
    } catch {
      return false
    }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Entry ids are 12 hex characters (`crypto.randomBytes(6)`). `_index.json` is writable through the
 * vault, so an id read from it is untrusted: `..` would make `rm -r` leave the trash directory.
 */
function isValidEntryId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{12}$/.test(id)
}

