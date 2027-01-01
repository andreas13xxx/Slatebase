// Business Logic Layer — VaultService

import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import path from 'node:path'
import type { IConfigService } from '../config/index.js'
import type { ILogger } from '../logger/index.js'
import type {
  IVaultManager,
  IVaultReader,
  VaultInfo,
  DirectoryTree,
  FileContent,
} from '../vault/index.js'
import { validateFilePath, assertRealPathInsideVault, generateVaultId, computeEtag, isGitMetadataPath, PathTraversalError } from '../vault/index.js'
import type { IVaultRegistry, IVaultShareRegistry, VaultShareEntry } from '../vault/registry.js'
import type { IUserRepository } from '../user/index.js'
import type { IAuditService } from '../audit/index.js'
import type { ITrashService } from '../trash/types.js'
import type { IVersionService } from '../version/types.js'
import type { IEventBus } from '../realtime/types.js'
import { validateVaultName, validateContentName } from './validation.js'

// --- Custom Errors ---

/**
 * Thrown when a vault with the given ID cannot be found.
 */
export class VaultNotFoundError extends Error {
  constructor(public readonly vaultId: string) {
    super(`Vault not found: ${vaultId}`)
    this.name = 'VaultNotFoundError'
  }
}

/**
 * Thrown when vault name validation fails.
 */
export class VaultValidationError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'VaultValidationError'
  }
}

/**
 * Thrown when a filesystem/storage operation fails.
 */
export class StorageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StorageError'
  }
}

/**
 * Builds a StorageError for a failed filesystem step that carries only the Node error code
 * (e.g. `EISDIR`). The full message holds absolute server paths and goes to the log only:
 * MCP and REST hand `StorageError.message` to the client.
 *
 * @param action - What failed, e.g. "Failed to write file".
 * @param error - The caught filesystem error.
 */
function storageFailure(action: string, error: unknown): StorageError {
  const code = typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'UNKNOWN'
  return new StorageError(`${action} (${code})`)
}

/**
 * Thrown when file content exceeds the configured maximum file size.
 */
export class FileTooLargeError extends Error {
  constructor(
    public readonly actualSize: number,
    public readonly maxSize: number,
  ) {
    super(`File content exceeds maximum size: ${actualSize} bytes (max: ${maxSize} bytes)`)
    this.name = 'FileTooLargeError'
  }
}

/**
 * Thrown when an ETag-based conflict is detected during file save.
 * The client's If-Match header does not match the current file's ETag.
 */
export class ConflictError extends Error {
  constructor(
    public readonly currentEtag: string,
    public readonly providedEtag: string,
  ) {
    super('File has been modified by another session')
    this.name = 'ConflictError'
  }
}

/**
 * Thrown when trying to delete a vault that has active shares.
 */
export class VaultHasActiveSharesError extends Error {
  constructor(
    public readonly vaultId: string,
    public readonly activeShares: VaultShareEntry[],
  ) {
    super(`Vault ${vaultId} has ${activeShares.length} active share(s) and cannot be deleted`)
    this.name = 'VaultHasActiveSharesError'
  }
}

/**
 * Thrown when trying to transfer ownership but other shares still exist.
 */
export class SharesNotRevokedError extends Error {
  constructor(
    public readonly vaultId: string,
    public readonly remainingShares: VaultShareEntry[],
  ) {
    super(`Cannot transfer ownership of vault ${vaultId}: ${remainingShares.length} share(s) must be revoked first`)
    this.name = 'SharesNotRevokedError'
  }
}

/**
 * Thrown when a user does not have the required access to a vault.
 */
export class VaultAccessDeniedError extends Error {
  constructor(
    public readonly vaultId: string,
    public readonly userId: string,
    public readonly requiredPermission: 'read' | 'write' | 'owner',
  ) {
    super(`Access denied: user ${userId} does not have ${requiredPermission} access to vault ${vaultId}`)
    this.name = 'VaultAccessDeniedError'
  }
}

/**
 * Thrown when the maximum number of shares per vault has been reached.
 */
export class ShareLimitError extends Error {
  constructor(
    public readonly vaultId: string,
    public readonly maxShares: number,
  ) {
    super(`Share limit reached: vault ${vaultId} already has ${maxShares} shares`)
    this.name = 'ShareLimitError'
  }
}

/**
 * Thrown when a share target is invalid (non-existent user or self-share).
 */
export class InvalidShareTargetError extends Error {
  constructor(
    public readonly code: 'USER_NOT_FOUND' | 'SELF_SHARE',
    message: string,
  ) {
    super(message)
    this.name = 'InvalidShareTargetError'
  }
}

/**
 * Thrown when a move destination is a subdirectory of the source.
 */
export class InvalidMoveError extends Error {
  constructor(
    public readonly sourcePath: string,
    public readonly destinationPath: string,
  ) {
    super(`Cannot move '${sourcePath}' into its own subdirectory '${destinationPath}'`)
    this.name = 'InvalidMoveError'
  }
}

/**
 * Thrown when a file/folder already exists at the target path.
 */
export class FileConflictError extends Error {
  constructor(public readonly targetPath: string) {
    super(`A file or folder already exists at: ${targetPath}`)
    this.name = 'FileConflictError'
  }
}

// Re-export InvalidNameError and validateContentName from validation module (defined there to avoid circular dependency)
export { InvalidNameError, validateContentName } from './validation.js'

// --- Types ---

/** One direct child of a listed folder (see `IVaultService.getEntry`). */
export interface VaultEntryChild {
  name: string
  /** Path relative to the vault root. */
  path: string
  type: 'file' | 'folder'
}

/** Result of `IVaultService.getEntry`. */
export type VaultEntry =
  | { exists: false }
  | {
      exists: true
      type: 'file' | 'folder'
      size: number
      /** Last-modified time, unix ms. */
      mtime: number
      /** Creation time, unix ms (mtime on filesystems without birthtime). */
      ctime: number
      /** Direct children, only for `type === 'folder'`. */
      children?: VaultEntryChild[]
    }


export interface FileSaveResult {
  path: string    // relative path from vault root
  name: string    // filename
  size: number    // written file size in bytes
  etag: string    // SHA-256 first 16 hex chars of saved content
  created: boolean // true if the file did not exist before this save (vs. an update)
}

// --- Interface ---

export interface IVaultService {
  initializeVaults(): Promise<void>
  getVaultList(userId?: string): VaultInfo[] | Promise<VaultInfo[]>
  getVaultTree(vaultId: string): DirectoryTree | Promise<DirectoryTree>
  getFileContent(vaultId: string, filePath: string): Promise<FileContent>
  resolveFilePath(vaultId: string, filePath: string): string
  /**
   * `createOnly` makes the write an exclusive create: it fails with `FileConflictError` when the path already
   * exists (no check-then-write gap). Used for `If-None-Match: *` and the plugin `adapter.writeExclusive`.
   * `mtimeMs` sets the file's modification time after the write (Obsidian's `DataWriteOptions.mtime`); a file
   * system cannot set the creation time, so there is no counterpart for `ctime`.
   */
  saveFile(vaultId: string, filePath: string, content: string | Buffer, ifMatch?: string, maxSize?: number, createOnly?: boolean, mtimeMs?: number): Promise<FileSaveResult>
  /**
   * Stats a path inside the vault and, for a folder, lists its direct children. Unlike the directory tree this
   * sees dot-prefixed entries (`.obsidian/...`), which is what Obsidian's `DataAdapter` shows plugins. `.git` and
   * symlinks are left out. A missing path answers `{ exists: false }` rather than throwing.
   */
  getEntry(vaultId: string, entryPath: string): Promise<VaultEntry>
  createVault(name: string, ownerId: string): Promise<VaultInfo>
  deleteVault(vaultId: string): Promise<void>
  /** Renames a vault (owner only, name unique among the owner's vaults). */
  renameVault(vaultId: string, ownerId: string, newName: string, ipAddress?: string): Promise<VaultInfo>
  deleteVaultWithChecks(vaultId: string, ownerId: string, force?: boolean): Promise<void>
  transferOwnership(vaultId: string, currentOwnerId: string, newOwnerId: string): Promise<void>
  deleteContent(vaultId: string, relativePath: string): Promise<void>

  /**
   * Moves a file or folder within a vault.
   * Creates missing intermediate directories automatically.
   * Updates the in-memory directory tree.
   *
   * @throws VaultNotFoundError - Vault does not exist
   * @throws PathTraversalError - Path traversal detected
   * @throws InvalidMoveError - Destination is subdirectory of source
   * @throws FileConflictError - File/folder already exists at destination
   * @throws StorageError - Filesystem error
   */
  moveContent(vaultId: string, sourcePath: string, destinationPath: string): Promise<{ newPath: string }>

  /**
   * Renames a file or folder within a vault.
   * Updates the in-memory directory tree.
   *
   * @throws VaultNotFoundError - Vault does not exist
   * @throws PathTraversalError - Path traversal detected
   * @throws InvalidNameError - Invalid characters in new name
   * @throws FileConflictError - File/folder already exists at target path
   * @throws StorageError - Filesystem error
   */
  renameContent(vaultId: string, filePath: string, newName: string): Promise<{ newPath: string }>
}

/** Maximum number of shares allowed per vault. */
export const MAX_SHARES_PER_VAULT = 20

/**
 * Interface for vault access control operations.
 * Manages ownership checks, share-based permissions, and share lifecycle.
 */
export interface IVaultAccessControl {
  /** Checks if the user has read access to the vault. Throws VaultAccessDeniedError if denied. */
  checkReadAccess(vaultId: string, userId: string): Promise<void>

  /** Checks if the user has write access to the vault. Throws VaultAccessDeniedError if denied. */
  checkWriteAccess(vaultId: string, userId: string): Promise<void>

  /** Checks if the user owns the vault. Throws VaultAccessDeniedError if the caller is not the owner. */
  checkOwnerAccess(vaultId: string, userId: string): Promise<void>

  /** Creates a share for a target user on a vault owned by ownerId. */
  createShare(vaultId: string, ownerId: string, targetUserId: string, permission: 'read' | 'write'): Promise<void>

  /** Revokes a share for a target user on a vault owned by ownerId. */
  revokeShare(vaultId: string, ownerId: string, targetUserId: string): Promise<void>

  /** Updates the permission level of an existing share. */
  updateSharePermission(vaultId: string, ownerId: string, targetUserId: string, permission: 'read' | 'write'): Promise<void>

  /**
   * Returns the owner plus every user with a share on the vault (deduplicated).
   * Used to scope realtime broadcasts (e.g. vault:change) to authorized users only.
   */
  getUsersWithAccess(vaultId: string): Promise<string[]>
}

// --- Implementation ---

export class VaultService implements IVaultService {
  constructor(
    private readonly vaultManager: IVaultManager,
    private readonly vaultReader: IVaultReader,
    private readonly configService: IConfigService,
    private readonly logger: ILogger,
    private readonly registry?: IVaultRegistry,
    private readonly shareRegistry?: IVaultShareRegistry,
    private readonly userRepository?: IUserRepository,
    private readonly auditService?: IAuditService,
    private readonly trashService?: ITrashService,
    private readonly versionService?: IVersionService,
    private readonly eventBus?: IEventBus,
  ) {}

  /**
   * Initializes vaults on startup: loads them, then reports any symlinks that
   * already exist in them.
   */
  async initializeVaults(): Promise<void> {
    await this.loadConfiguredVaults()

    // Pre-existing symlinks (synced in before this protection existed, or part
    // of a directory an operator mounted as a vault) are reported once, not
    // removed — deleting an operator's files is not this layer's call. File
    // access through them is refused by assertRealPathInsideVault regardless.
    // Fire-and-forget: a large vault must not delay the server start.
    this.warnAboutExistingSymlinks().catch((error: unknown) => {
      this.logger.warn('Symlink scan failed', {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  }

  /**
   * Loads the configured vaults into VaultManager's in-memory map.
   *
   * If a VaultRegistry is configured, loads vault entries from the registry,
   * verifies each storage directory exists, and reads the directory tree.
   * Missing directories are skipped with a warning log.
   *
   * Falls back to static config loading (via IVaultManager.loadVaults) when
   * no registry is configured, maintaining backward compatibility.
   */
  private async loadConfiguredVaults(): Promise<void> {
    if (!this.registry) {
      // Backward compatibility: no registry configured, use static config
      const configs = this.configService.getVaultConfigs()
      await this.vaultManager.loadVaults(configs)
      return
    }

    const entries = await this.registry.load()

    if (entries.length === 0) {
      this.logger.info('Vault registry is empty, no vaults to load')
      return
    }

    for (const entry of entries) {
      try {
        await fs.access(entry.storagePath)
      } catch {
        this.logger.warn('Vault storage directory not found, skipping vault', {
          vaultId: entry.id,
          name: entry.name,
          storagePath: entry.storagePath,
        })
        continue
      }

      const vaultInfo: VaultInfo = {
        id: entry.id,
        name: entry.name,
        path: entry.storagePath,
        status: 'loaded',
        ...(entry.ownerId !== undefined ? { ownerId: entry.ownerId } : {}),
      }

      this.vaultManager.addVault({ info: vaultInfo })

      this.logger.info('Vault loaded from registry', {
        vaultId: entry.id,
        name: entry.name,
        path: entry.storagePath,
      })
    }
  }

  /**
   * Logs a warning for every symlink found in the loaded vaults.
   *
   * Visibility only: an operator who mounted an existing directory as a vault,
   * or who synced from a remote before `core.symlinks=false` was in place, has
   * no other way to notice that those entries are now inert.
   *
   * `readdir` with `withFileTypes` reports symlinks with lstat semantics, so
   * they are never followed here — recursion cannot loop. Dot-prefixed
   * directories are skipped, as everywhere else in the vault code.
   */
  private async warnAboutExistingSymlinks(): Promise<void> {
    for (const vault of this.vaultManager.getAllVaults()) {
      await this.scanForSymlinks(vault.info.id, vault.info.path, vault.info.path)
    }
  }

  private async scanForSymlinks(vaultId: string, rootPath: string, dirPath: string): Promise<void> {
    let entries
    try {
      entries = await fs.readdir(dirPath, { withFileTypes: true })
    } catch {
      return // Unreadable directory — nothing to report, and not worth failing over
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue

      const absolutePath = path.join(dirPath, entry.name)

      if (entry.isSymbolicLink()) {
        const target = await fs.readlink(absolutePath).catch(() => '<unreadable>')
        this.logger.warn('Symlink found in vault — file access through it is refused', {
          vaultId,
          path: path.relative(rootPath, absolutePath).replaceAll('\\', '/'),
          target,
        })
      } else if (entry.isDirectory()) {
        await this.scanForSymlinks(vaultId, rootPath, absolutePath)
      }
    }
  }

  /**
   * Returns VaultInfo[] filtered by user access.
   * If userId is provided, returns only vaults the user owns or has been shared with.
   * If no userId is provided (backward compatibility), returns all vaults.
   */
  async getVaultList(userId?: string): Promise<VaultInfo[]> {
    const allVaults = this.vaultManager.getAllVaults().map((vault) => vault.info)

    if (userId === undefined) {
      return allVaults
    }

    // Get all shares for this user
    const userShares = this.shareRegistry
      ? await this.shareRegistry.getSharesForUser(userId)
      : []
    const shareMap = new Map(userShares.map((s) => [s.vaultId, s.permission]))

    // Return vaults where user is owner OR has a share, with permission info
    return allVaults
      .filter((vault) => vault.ownerId === userId || shareMap.has(vault.id))
      .map((vault) => {
        const permission: 'owner' | 'read' | 'write' = vault.ownerId === userId
          ? 'owner'
          : (shareMap.get(vault.id) ?? 'read')
        return { ...vault, permission }
      })
  }

  /**
   * Retrieves the directory tree for a vault, freshly read from disk.
   * Throws VaultNotFoundError if the vault does not exist.
   */
  getVaultTree(vaultId: string): DirectoryTree | Promise<DirectoryTree> {
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }
    // Always read fresh from disk to reflect external changes (e.g. sync)
    return this.vaultReader.readDirectory(
      vault.info.path,
      this.configService.getServerConfig().maxDirectoryDepth,
    )
  }

  /**
   * Resolves and validates a file path within a vault.
   * Returns the absolute path to the file on disk.
   * Throws VaultNotFoundError if vault doesn't exist.
   * Throws PathTraversalError if path traversal is detected.
   */
  resolveFilePath(vaultId: string, filePath: string): string {
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }
    return validateFilePath(vault.info.path, filePath)
  }

  /**
   * Reads file content from a vault.
   * Validates the vault exists, validates the file path against traversal,
   * then reads the file via IVaultReader.
   */
  async getFileContent(vaultId: string, filePath: string): Promise<FileContent> {
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    const resolvedPath = validateFilePath(vault.info.path, filePath)
    const maxFileSize = this.configService.getServerConfig().maxFileSize

    this.logger.debug('Reading file', { vaultId, filePath, resolvedPath })

    const fileContent = await this.vaultReader.readFile(resolvedPath, maxFileSize, {
      vaultId,
      rootPath: vault.info.path,
    })

    // Override path with the relative path from vault root
    fileContent.path = filePath

    return fileContent
  }

  /** True when `entryPath` fails validation only because of its git segments (not `..`, absolute or NUL). */
  private isOnlyGitBlocked(vaultRoot: string, entryPath: string): boolean {
    const neutral = decodeURIComponent(entryPath)
      .split(/[\\/]/)
      .map((segment) => (isGitMetadataPath(segment) ? 'git-dir' : segment))
      .join('/')
    try {
      validateFilePath(vaultRoot, neutral)
      return true
    } catch {
      return false
    }
  }

  async getEntry(vaultId: string, entryPath: string): Promise<VaultEntry> {
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }
    // The vault root itself is a valid folder to list; validateFilePath only accepts paths below it.
    const isRoot = entryPath === '' || entryPath === '.'
    let resolvedPath: string
    if (isRoot) {
      resolvedPath = vault.info.path
    } else {
      try {
        resolvedPath = validateFilePath(vault.info.path, entryPath)
      } catch (error) {
        // The git directory is the Git-Sync working tree: its contents (config, hooks) stay unreadable and the
        // folder listing below already leaves it out. A plugin probing it (Obsidian Git stats `.git/HEAD`) is
        // told "absent", the same answer the listing gives, instead of a path-traversal error. Anything else
        // wrong with the path (`..`, absolute, NUL) still fails: only a path that is valid once its git
        // segments are neutralised gets this answer.
        if (error instanceof PathTraversalError && isGitMetadataPath(entryPath) && this.isOnlyGitBlocked(vault.info.path, entryPath)) {
          return { exists: false }
        }
        throw error
      }
    }
    await assertRealPathInsideVault(vault.info.path, resolvedPath, {
      vaultId,
      requestedPath: entryPath,
      logger: this.logger,
    })

    let stats
    try {
      stats = await fs.lstat(resolvedPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') {
        return { exists: false }
      }
      throw storageFailure('Failed to read path', error)
    }
    // Symlinks are never followed (they count as absent), like everywhere else in the vault.
    if (stats.isSymbolicLink() || (!stats.isFile() && !stats.isDirectory())) {
      return { exists: false }
    }

    const base = {
      exists: true as const,
      size: stats.isFile() ? stats.size : 0,
      mtime: Math.round(stats.mtimeMs),
      ctime: Math.round(stats.birthtimeMs > 0 ? stats.birthtimeMs : stats.mtimeMs),
    }
    if (stats.isFile()) {
      return { ...base, type: 'file' }
    }

    let dirents
    try {
      dirents = await fs.readdir(resolvedPath, { withFileTypes: true })
    } catch (error) {
      throw storageFailure('Failed to list folder', error)
    }
    const prefix = path.relative(vault.info.path, resolvedPath).replaceAll('\\', '/')
    const children: VaultEntryChild[] = []
    for (const dirent of dirents) {
      if (isGitMetadataPath(dirent.name)) continue
      if (!dirent.isFile() && !dirent.isDirectory()) continue
      children.push({
        name: dirent.name,
        path: prefix ? `${prefix}/${dirent.name}` : dirent.name,
        type: dirent.isDirectory() ? 'folder' : 'file',
      })
    }
    children.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
    return { ...base, type: 'folder', children }
  }

  /**
   * Saves file content to a vault.
   * 1. Validates vault exists (throws VaultNotFoundError if not)
   * 2. Validates file path with validateFilePath (throws PathTraversalError if traversal detected)
   * 3. If ifMatch is provided, checks current file's ETag (throws ConflictError on mismatch)
   * 4. Checks content size against maxFileSize (throws FileTooLargeError if exceeded)
   * 5. Creates intermediate directories with fs.mkdir(recursive: true)
   * 6. Writes content atomically: write to temp file, then rename
   * 7. Refreshes the vault's in-memory directory tree
   * 8. Returns { path, name, size, etag }
   *
   * `content` is either UTF-8 text or a Buffer of raw bytes (binary files —
   * images, PDFs — written via the MCP `write_file` tool or an import).
   *
   * `maxSize` overrides the server-wide `maxFileSize` for this write. MCP
   * passes its own (larger) limit so binary attachments can be written back at
   * the same size they can be read.
   */
  async saveFile(vaultId: string, filePath: string, content: string | Buffer, ifMatch?: string, maxSize?: number, createOnly = false, mtimeMs?: number): Promise<FileSaveResult> {
    // 1. Validate vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // 2. Validate file path (path traversal protection, string level + symlinks)
    const resolvedPath = validateFilePath(vault.info.path, filePath)
    await assertRealPathInsideVault(vault.info.path, resolvedPath, {
      vaultId,
      requestedPath: filePath,
      logger: this.logger,
    })

    // 3. ETag conflict detection (only if If-Match header was provided)
    if (ifMatch !== undefined) {
      try {
        const existingContent = await fs.readFile(resolvedPath)
        const currentEtag = computeEtag(existingContent)
        if (ifMatch !== currentEtag) {
          throw new ConflictError(currentEtag, ifMatch)
        }
      } catch (error) {
        if (error instanceof ConflictError) {
          throw error
        }
        // File doesn't exist yet — no conflict possible, proceed with save
      }
    }

    // 4. Check content size against maxFileSize
    const contentBuffer = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf-8')
    const contentBytes = contentBuffer.length
    const maxFileSize = maxSize ?? this.configService.getServerConfig().maxFileSize
    if (contentBytes > maxFileSize) {
      throw new FileTooLargeError(contentBytes, maxFileSize)
    }

    // 4b. Create version of existing file before overwriting (an exclusive create never overwrites)
    if (this.versionService && !createOnly) {
      const maxPerFile = this.configService.getVersionsConfig().maxPerFile
      if (maxPerFile > 0) {
        try {
          const currentContent = await fs.readFile(resolvedPath)
          await this.versionService.createVersion(vaultId, filePath, currentContent)
        } catch (error) {
          // File doesn't exist yet — no version to create
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
            this.logger.warn('Failed to create version before save', {
              vaultId,
              filePath,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }
      }
    }

    // 5. Create intermediate directories
    const dir = path.dirname(resolvedPath)
    await fs.mkdir(dir, { recursive: true })

    // 5b. Determine whether this is a create or an update (for activity recording).
    let fileExistedBefore = false
    try {
      await fs.stat(resolvedPath)
      fileExistedBefore = true
    } catch {
      // ENOENT — a new file
    }

    // 6. Atomic write: write to temp file, then rename
    const tempPath = `${resolvedPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
    try {
      await fs.writeFile(tempPath, contentBuffer)
      if (createOnly) {
        // link() fails with EEXIST when the target exists, so the check and the create are one step; the temp
        // file keeps the content from showing up half written.
        await fs.link(tempPath, resolvedPath)
        await fs.unlink(tempPath)
      } else {
        await fs.rename(tempPath, resolvedPath)
      }
    } catch (error) {
      // Clean up temp file on failure
      try {
        await fs.unlink(tempPath)
      } catch {
        // Temp file may not exist if writeFile failed
      }
      if (createOnly && (error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new FileConflictError(filePath)
      }
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to save file', { vaultId, filePath, error: message })
      throw storageFailure('Failed to write file', error)
    }

    // 6b. Apply a caller-supplied modification time (the rename kept the temp file's write time).
    if (mtimeMs !== undefined) {
      try {
        const when = new Date(mtimeMs)
        await fs.utimes(resolvedPath, when, when)
      } catch (error) {
        this.logger.warn('Could not set the file modification time', {
          vaultId,
          filePath,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    // 7. Compute ETag of saved content
    const etag = computeEtag(contentBuffer)

    this.logger.info('File saved', { vaultId, filePath, size: contentBytes })

    return {
      path: filePath,
      name: path.basename(filePath),
      size: contentBytes,
      etag,
      created: !fileExistedBefore,
    }
  }

  /**
   * Creates a new vault with the given name.
   * 1. Validates the name using the validation module
   * 2. Generates a vault ID from the storage path
   * 3. Creates the vault storage directory
   * 4. Adds entry to VaultRegistry (with ownerId if provided)
   * 5. Loads the vault into VaultManager's in-memory map
   *
   * Atomicity guarantees:
   * - On filesystem failure: do not add to registry
   * - On registry failure after mkdir: remove the created directory
   */
  async createVault(name: string, ownerId: string): Promise<VaultInfo> {
    if (!this.registry) {
      throw new StorageError('VaultRegistry is not configured')
    }

    // 1. Validate name. Uniqueness is scoped to the user's OWN vaults only:
    // vault IDs are path-derived and globally unique, so same-named vaults
    // never collide technically. A shared vault's name must not block the
    // user from creating one of their own with that name.
    const existingNames = this.vaultManager
      .getAllVaults()
      .filter((v) => v.info.ownerId === ownerId)
      .map((v) => v.info.name)
    const validationResult = validateVaultName(name, existingNames)

    if (!validationResult.valid) {
      throw new VaultValidationError(validationResult.code, validationResult.message)
    }

    // 1b. Enforce the per-user vault cap. Every vault costs a link index, a
    // watcher and a plugin directory, so the bound that matters is what one
    // account can claim — not an instance-wide count.
    const maxPerUser = this.configService.getServerConfig().maxVaultsPerUser
    const ownedCount = this.vaultManager
      .getAllVaults()
      .filter((v) => v.info.ownerId === ownerId).length

    if (ownedCount >= maxPerUser) {
      throw new VaultValidationError(
        'VAULT_LIMIT_REACHED',
        `Maximum number of vaults reached (${maxPerUser}). Delete a vault or ask an administrator to raise the limit.`,
      )
    }

    // 2. Compute storage path and generate vault ID
    const dataDir = this.configService.getServerConfig().dataDir
    const resolvedDataDir = path.resolve(dataDir)
    const vaultsDir = path.join(resolvedDataDir, 'vaults')

    // Generate a unique storage path using timestamp + random, then derive the vault ID from it.
    // Per design: directory is named by vault ID (<dataDir>/vaults/<vaultId>/)
    const tempDirName = `${Date.now()}-${Math.random().toString(36).substring(2, 10)}`
    const tempPath = path.join(vaultsDir, tempDirName)
    const vaultId = generateVaultId(tempPath)

    // Use the vault ID as the directory name (per design: <dataDir>/vaults/<vaultId>/)
    const finalStoragePath = path.join(vaultsDir, vaultId)

    // 3. Create vault storage directory
    try {
      await fs.mkdir(finalStoragePath, { recursive: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to create vault directory', { path: finalStoragePath, error: message })
      throw storageFailure('Failed to create vault storage directory', error)
    }

    // 4. Add entry to VaultRegistry
    const registryEntry = {
      id: vaultId,
      name,
      storagePath: finalStoragePath,
      createdAt: new Date().toISOString(),
      ownerId,
    }

    try {
      await this.registry.addEntry(registryEntry)
    } catch (error) {
      // Atomicity: remove the created directory on registry failure
      this.logger.error('Failed to add vault to registry, rolling back directory creation', {
        vaultId,
        error: error instanceof Error ? error.message : String(error),
      })
      try {
        await fs.rm(finalStoragePath, { recursive: true, force: true })
      } catch (cleanupError) {
        this.logger.error('Failed to clean up vault directory after registry failure', {
          path: finalStoragePath,
          error: cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
        })
      }
      throw new StorageError('Failed to persist vault metadata')
    }

    // 5. Load vault into VaultManager's in-memory map
    const vaultInfo: VaultInfo = {
      id: vaultId,
      name,
      path: finalStoragePath,
      status: 'loaded',
      ownerId,
      permission: 'owner',
    }

    this.vaultManager.addVault({ info: vaultInfo })

    this.logger.info('Vault created', { vaultId, name, path: finalStoragePath, ownerId })

    return vaultInfo
  }

  /**
   * Deletes a vault by its ID.
   * 1. Verifies the vault exists (throws VaultNotFoundError if not)
   * 2. Stops serving the vault (VaultManager) so late writes are rejected, not recreating the directory
   * 3. Removes the vault storage directory recursively (on failure the vault is served again)
   * 4. Only after successful directory removal: removes entry from VaultRegistry
   *
   * Atomicity guarantees:
   * - On filesystem failure: do NOT remove from registry, throw error
   */
  async deleteVault(vaultId: string): Promise<void> {
    if (!this.registry) {
      throw new StorageError('VaultRegistry is not configured')
    }

    // 1. Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    const storagePath = vault.info.path

    // 2. Stop serving the vault BEFORE touching the disk: a client (e.g. a running plugin) that keeps
    // writing would otherwise recreate the directory right after it was removed.
    this.vaultManager.removeVault(vaultId)

    // 3. Remove vault storage directory recursively
    try {
      await fs.rm(storagePath, { recursive: true, force: true })
    } catch (error) {
      // On filesystem failure: do NOT remove from registry, serve the vault again
      this.vaultManager.addVault(vault)
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to remove vault directory', { vaultId, path: storagePath, error: message })
      throw storageFailure('Failed to remove vault storage directory', error)
    }

    // 4. Only after successful directory removal: remove from registry
    try {
      await this.registry.removeEntry(vaultId)
    } catch (error) {
      // Log but don't throw — directory is already gone, best-effort registry cleanup
      this.logger.error('Failed to remove vault from registry after directory deletion', {
        vaultId,
        error: error instanceof Error ? error.message : String(error),
      })
    }

    this.logger.info('Vault deleted', { vaultId, path: storagePath })
  }

  /**
   * Renames a vault. Owner only; the new name must be unique among the owner's
   * vaults (same rule as createVault). The ID and storage path are derived from
   * the storage path, so only the registry entry and the in-memory name change.
   *
   * @throws VaultNotFoundError - Vault missing or caller is not the owner
   * @throws VaultValidationError - Invalid or conflicting name
   */
  async renameVault(vaultId: string, ownerId: string, newName: string, ipAddress = '0.0.0.0'): Promise<VaultInfo> {
    if (!this.registry) {
      throw new StorageError('VaultRegistry is not configured')
    }

    const vault = this.vaultManager.getVault(vaultId)
    if (!vault || vault.info.ownerId !== ownerId) {
      throw new VaultNotFoundError(vaultId)
    }

    const existingNames = this.vaultManager
      .getAllVaults()
      .filter((v) => v.info.ownerId === ownerId && v.info.id !== vaultId)
      .map((v) => v.info.name)
    const validationResult = validateVaultName(newName, existingNames)
    if (!validationResult.valid) {
      throw new VaultValidationError(validationResult.code, validationResult.message)
    }

    await this.registry.updateEntries((currentEntries) => {
      const target = currentEntries.find((e) => e.id === vaultId)
      if (!target || target.ownerId !== ownerId) {
        throw new VaultNotFoundError(vaultId)
      }
      target.name = newName
    })

    const oldName = vault.info.name
    vault.info.name = newName
    this.logger.info('Vault renamed', { vaultId, name: newName })

    await this.auditService?.log({
      userId: ownerId,
      action: 'VAULT_RENAMED',
      target: vaultId,
      ipAddress,
      success: true,
      details: JSON.stringify({ oldName, newName }),
    })
    return vault.info
  }

  /**
   * Deletes a vault with ownership and share checks.
   *
   * If force=false (default) and the vault has active shares, throws
   * VaultHasActiveSharesError with the list of active shares.
   *
   * If force=true, revokes all shares first, then deletes the vault.
   *
   * Validates that the caller is the vault owner before proceeding.
   */
  async deleteVaultWithChecks(vaultId: string, ownerId: string, force?: boolean): Promise<void> {
    if (!this.registry) {
      throw new StorageError('VaultRegistry is not configured')
    }
    if (!this.shareRegistry) {
      throw new StorageError('VaultShareRegistry is not configured')
    }

    // Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // Verify ownership via registry
    await this.registry.load()
    const entry = this.registry.findById(vaultId)
    if (!entry || entry.ownerId !== ownerId) {
      throw new VaultNotFoundError(vaultId)
    }

    // Check for active shares
    const shares = await this.shareRegistry.getSharesForVault(vaultId)

    if (shares.length > 0 && !force) {
      throw new VaultHasActiveSharesError(vaultId, shares)
    }

    // If force=true, revoke all shares first
    if (shares.length > 0 && force) {
      await this.shareRegistry.removeAllSharesForVault(vaultId)
      this.logger.info('All shares revoked for forced vault deletion', { vaultId, revokedCount: shares.length })
    }

    // Proceed with actual deletion
    await this.deleteVault(vaultId)
  }

  /**
   * Transfers ownership of a vault to a new owner.
   *
   * Preconditions:
   * - Caller must be the current owner
   * - All shares except to the new owner must be revoked first
   * - New owner must exist
   *
   * After transfer:
   * - Registry entry ownerId is updated to newOwnerId
   * - Old owner loses all access (any share to old owner is removed)
   * - New owner gets full control as the vault owner
   */
  async transferOwnership(vaultId: string, currentOwnerId: string, newOwnerId: string): Promise<void> {
    if (!this.registry) {
      throw new StorageError('VaultRegistry is not configured')
    }
    if (!this.shareRegistry) {
      throw new StorageError('VaultShareRegistry is not configured')
    }
    if (!this.userRepository) {
      throw new StorageError('UserRepository is not configured')
    }

    // Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // Verify current ownership via registry
    const entries = await this.registry.load()
    const entry = entries.find((e) => e.id === vaultId)
    if (!entry || entry.ownerId !== currentOwnerId) {
      throw new VaultNotFoundError(vaultId)
    }

    // Verify new owner exists — try by ID first, then by username
    let newOwner = await this.userRepository.findById(newOwnerId)
    if (!newOwner) {
      newOwner = await this.userRepository.findByUsername(newOwnerId)
    }
    if (!newOwner) {
      throw new VaultValidationError('USER_NOT_FOUND', `Target user not found: ${newOwnerId}`)
    }

    // Use the resolved userId for all subsequent operations
    const resolvedNewOwnerId = newOwner.userId

    // Check that all shares except to the new owner are revoked
    const shares = await this.shareRegistry.getSharesForVault(vaultId)
    const remainingShares = shares.filter((s) => s.userId !== resolvedNewOwnerId)
    if (remainingShares.length > 0) {
      throw new SharesNotRevokedError(vaultId, remainingShares)
    }

    // Transfer ownership: atomically re-verify current ownership and persist,
    // closing the race window between the pre-check above and this write (a
    // concurrent transfer completing in between would otherwise be silently
    // overwritten by this stale `entries` snapshot).
    await this.registry.updateEntries((currentEntries) => {
      const target = currentEntries.find((e) => e.id === vaultId)
      if (!target || target.ownerId !== currentOwnerId) {
        throw new VaultNotFoundError(vaultId)
      }
      target.ownerId = resolvedNewOwnerId
    })

    // Update in-memory VaultManager so getVaultList reflects the new owner immediately
    vault.info.ownerId = resolvedNewOwnerId

    // Remove any share the new owner had (they are now the owner, no share needed)
    const newOwnerShare = shares.find((s) => s.userId === resolvedNewOwnerId)
    if (newOwnerShare) {
      await this.shareRegistry.removeShare(vaultId, resolvedNewOwnerId)
    }

    // Revoke old owner access (remove any share that might exist for old owner)
    await this.shareRegistry.removeShare(vaultId, currentOwnerId)

    this.logger.info('Vault ownership transferred', {
      vaultId,
      fromOwner: currentOwnerId,
      toOwner: resolvedNewOwnerId,
    })

    await this.auditService?.log({
      userId: currentOwnerId,
      action: 'VAULT_OWNERSHIP_TRANSFERRED',
      target: vaultId,
      ipAddress: '0.0.0.0',
      success: true,
      details: JSON.stringify({ fromOwner: currentOwnerId, toOwner: resolvedNewOwnerId }),
    })
  }

  /**
   * Deletes a file or folder within a vault.
   * 1. Verifies the vault exists (throws VaultNotFoundError if not)
   * 2. Validates the path using validateFilePath (path traversal protection)
   * 3. Checks if the path exists on the filesystem (throws ENOENT error if not)
   * 4. Removes the file or folder recursively
   */
  async deleteContent(vaultId: string, relativePath: string): Promise<void> {
    // 1. Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // 2. Validate path (path traversal protection, string level + symlinks)
    const resolvedPath = validateFilePath(vault.info.path, relativePath)
    await assertRealPathInsideVault(vault.info.path, resolvedPath, {
      vaultId,
      requestedPath: relativePath,
      logger: this.logger,
    })

    // 3. Check if path exists on filesystem
    try {
      await fs.access(resolvedPath)
    } catch {
      const error = new Error(`File or folder not found at path: ${relativePath}`)
      ;(error as NodeJS.ErrnoException).code = 'ENOENT'
      throw error
    }

    // 4. Delete using trash service or permanent deletion
    const retentionDays = this.configService.getTrashConfig().retentionDays

    if (this.trashService) {
      if (retentionDays > 0) {
        // Soft-delete: move to trash
        await this.trashService.moveToTrash(vaultId, relativePath)
      } else {
        // Immediate permanent deletion (retentionDays === 0)
        await this.trashService.deleteImmediately(vaultId, relativePath)
        // Delete associated versions on permanent deletion
        if (this.versionService) {
          try {
            await this.versionService.deleteVersions(vaultId, relativePath)
          } catch (error) {
            this.logger.warn('Failed to delete versions after permanent deletion', {
              vaultId,
              path: relativePath,
              error: error instanceof Error ? error.message : String(error),
            })
          }
        }
      }
    } else {
      // Fallback: no trash service, delete directly (original behavior)
      await fs.rm(resolvedPath, { recursive: true })
      // Delete associated versions on permanent deletion
      if (this.versionService) {
        try {
          await this.versionService.deleteVersions(vaultId, relativePath)
        } catch (error) {
          this.logger.warn('Failed to delete versions after permanent deletion', {
            vaultId,
            path: relativePath,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }

    // 5. Publish vault:change event, scoped to the vault's owner and shared users
    if (this.eventBus) {
      const target = this.registry && this.shareRegistry
        ? { kind: 'users' as const, userIds: await resolveVaultAccessUserIds(vaultId, this.registry, this.shareRegistry) }
        : { kind: 'broadcast' as const }
      this.eventBus.publish({
        type: 'vault:change',
        payload: { vaultId, action: 'deleted', path: relativePath },
        target,
      })
    }

    this.logger.info('Content deleted', { vaultId, path: relativePath, resolvedPath })
  }

  /**
   * Moves a file or folder within a vault.
   * 1. Verifies the vault exists (throws VaultNotFoundError if not)
   * 2. Validates source and destination paths with validateFilePath (path traversal protection)
   * 3. Checks for circular move (destination is subdirectory of source)
   * 4. Checks source exists
   * 5. Creates intermediate directories at destination
   * 6. Moves, atomically detecting a destination conflict for files via
   *    moveNoClobber (directories fall back to check-then-rename)
   * 7. Returns { newPath: destinationPath }
   */
  async moveContent(vaultId: string, sourcePath: string, destinationPath: string): Promise<{ newPath: string }> {
    // 1. Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // 2. Validate both paths (path traversal protection, string level + symlinks)
    const absoluteSourcePath = validateFilePath(vault.info.path, sourcePath)
    const absoluteDestPath = validateFilePath(vault.info.path, destinationPath)
    await assertRealPathInsideVault(vault.info.path, absoluteSourcePath, {
      vaultId,
      requestedPath: sourcePath,
      logger: this.logger,
    })
    await assertRealPathInsideVault(vault.info.path, absoluteDestPath, {
      vaultId,
      requestedPath: destinationPath,
      logger: this.logger,
    })

    // 3. Check for circular move (destination is subdirectory of source)
    // Normalize paths for comparison using forward slashes
    const normalizedSource = sourcePath.replace(/\\/g, '/')
    const normalizedDest = destinationPath.replace(/\\/g, '/')
    if (normalizedDest.startsWith(normalizedSource + '/')) {
      throw new InvalidMoveError(sourcePath, destinationPath)
    }

    // 4. Check source exists (and determine whether it's a file or directory)
    let sourceStat
    try {
      sourceStat = await fs.stat(absoluteSourcePath)
    } catch {
      const error = new Error(`File or folder not found at path: ${sourcePath}`)
      ;(error as NodeJS.ErrnoException).code = 'ENOENT'
      throw error
    }

    // 5. Create intermediate directories at destination
    const destDir = path.dirname(absoluteDestPath)
    await fs.mkdir(destDir, { recursive: true })

    // 6. Move, detecting a conflict at the destination and performing the move
    // in one step where possible (see moveNoClobber for why files vs.
    // directories are handled differently).
    try {
      await this.moveNoClobber(absoluteSourcePath, absoluteDestPath, sourceStat.isDirectory(), destinationPath)
    } catch (error) {
      if (error instanceof FileConflictError) {
        throw error
      }
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to move content', { vaultId, sourcePath, destinationPath, error: message })
      throw storageFailure('Failed to move content', error)
    }

    // 7b. Move associated versions
    if (this.versionService) {
      try {
        await this.versionService.moveVersions(vaultId, sourcePath, destinationPath)
      } catch (error) {
        this.logger.warn('Failed to move versions after content move', {
          vaultId,
          sourcePath,
          destinationPath,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    this.logger.info('Content moved', { vaultId, sourcePath, destinationPath })

    return { newPath: destinationPath }
  }

  /**
   * Renames a file or folder within a vault.
   * 1. Verifies the vault exists (throws VaultNotFoundError if not)
   * 2. Validates the file path with validateFilePath (path traversal protection)
   * 3. Validates the new name with validateContentName (invalid characters, length)
   * 4. Computes the target path (same directory, new name)
   * 5. Checks if source exists (throws ENOENT error if not)
   * 6. Renames, atomically detecting a target conflict for files via
   *    moveNoClobber (directories fall back to check-then-rename)
   * 7. Returns { newPath } — the new relative path
   */
  async renameContent(vaultId: string, filePath: string, newName: string): Promise<{ newPath: string }> {
    // 1. Verify vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // 2. Validate file path (path traversal protection, string level + symlinks)
    const resolvedSourcePath = validateFilePath(vault.info.path, filePath)
    await assertRealPathInsideVault(vault.info.path, resolvedSourcePath, {
      vaultId,
      requestedPath: filePath,
      logger: this.logger,
    })

    // 3. Validate new name (invalid characters, length, path traversal sequences)
    validateContentName(newName)
    // The new name bypasses validateFilePath, so the `.git` guard is applied here
    if (isGitMetadataPath(newName)) {
      throw new PathTraversalError(newName)
    }

    // 4. Compute target path: same directory as source, but with new name
    const sourceDir = path.dirname(resolvedSourcePath)
    const resolvedTargetPath = path.join(sourceDir, newName)

    // 4b. Defense-in-depth: verify computed target stays within the vault root
    //     (validateContentName rejects '..' but we double-check the resolved path)
    if (!resolvedTargetPath.startsWith(vault.info.path + path.sep)) {
      throw new InvalidMoveError(filePath, newName)
    }
    await assertRealPathInsideVault(vault.info.path, resolvedTargetPath, {
      vaultId,
      requestedPath: newName,
      logger: this.logger,
    })

    // 5. Check if source exists (and determine whether it's a file or directory)
    let sourceStat
    try {
      sourceStat = await fs.stat(resolvedSourcePath)
    } catch {
      const error = new Error(`File or folder not found at path: ${filePath}`)
      ;(error as NodeJS.ErrnoException).code = 'ENOENT'
      throw error
    }

    // 6. Rename, detecting a conflict at the target and performing the rename
    // in one step where possible (see moveNoClobber for why files vs.
    // directories are handled differently).
    const relativeTargetPath = path.relative(vault.info.path, resolvedTargetPath).replace(/\\/g, '/')
    try {
      await this.moveNoClobber(resolvedSourcePath, resolvedTargetPath, sourceStat.isDirectory(), relativeTargetPath)
    } catch (error) {
      if (error instanceof FileConflictError) {
        throw error
      }
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to rename content', { vaultId, filePath, newName, error: message })
      throw storageFailure('Failed to rename', error)
    }

    // 7b. Move associated versions to reflect new path
    const sourceRelativeDir = path.dirname(filePath).replace(/\\/g, '/')
    const newRelativePath = sourceRelativeDir === '.' ? newName : `${sourceRelativeDir}/${newName}`

    if (this.versionService) {
      try {
        await this.versionService.moveVersions(vaultId, filePath, newRelativePath)
      } catch (error) {
        this.logger.warn('Failed to move versions after rename', {
          vaultId,
          oldPath: filePath,
          newPath: newRelativePath,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    // 8. Compute and return the new relative path
    this.logger.info('Content renamed', { vaultId, oldPath: filePath, newName, newPath: newRelativePath })

    return { newPath: newRelativePath }
  }

  /**
   * Moves `sourcePath` to `destPath`, throwing FileConflictError if something
   * already exists at the destination.
   *
   * For files, this is done atomically via fs.link() + fs.unlink(): link()
   * fails with EEXIST if the destination already exists, so there is no gap
   * between checking and acting — unlike a separate fs.access() check followed
   * by fs.rename(), where a file created at the destination in between would
   * be silently overwritten by rename().
   *
   * Directories can't be hard-linked, so they fall back to a check-then-rename;
   * that path still has a (narrower) TOCTOU window, which isn't avoidable
   * without OS-level exclusive-rename support.
   */
  private async moveNoClobber(
    sourcePath: string,
    destPath: string,
    isDirectory: boolean,
    conflictRelativePath: string,
  ): Promise<void> {
    if (isDirectory) {
      try {
        await fs.access(destPath)
        throw new FileConflictError(conflictRelativePath)
      } catch (error) {
        if (error instanceof FileConflictError) {
          throw error
        }
        // ENOENT — expected, nothing exists at the destination
      }
      await fs.rename(sourcePath, destPath)
      return
    }

    try {
      await fs.link(sourcePath, destPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new FileConflictError(conflictRelativePath)
      }
      throw error
    }

    try {
      await fs.unlink(sourcePath)
    } catch (error) {
      // Roll back the link so a failed move doesn't leave a duplicate behind
      try { await fs.unlink(destPath) } catch { /* best effort */ }
      throw error
    }
  }
}


// --- Shared Helpers ---

/**
 * Returns the owner plus every user with a share on the vault (deduplicated).
 * Used to scope realtime broadcasts (e.g. vault:change) to authorized users only.
 */
async function resolveVaultAccessUserIds(
  vaultId: string,
  vaultRegistry: IVaultRegistry,
  shareRegistry: IVaultShareRegistry,
): Promise<string[]> {
  const entry = vaultRegistry.findById(vaultId)
  const shares = await shareRegistry.getSharesForVault(vaultId)

  const userIds = new Set<string>()
  if (entry?.ownerId) {
    userIds.add(entry.ownerId)
  }
  for (const share of shares) {
    userIds.add(share.userId)
  }

  return Array.from(userIds)
}

// --- Vault Access Control Implementation ---

/**
 * Service that enforces vault access control based on ownership and share permissions.
 *
 * Access rules:
 * - Owner has full read/write access to their vault.
 * - Users with a "read" share can only read; write attempts are rejected.
 * - Users with a "write" share can read and write.
 * - Users without ownership or a share are rejected for any access.
 *
 * Share rules:
 * - Max 20 shares per vault.
 * - Cannot share with self.
 * - Cannot share with non-existent users.
 */
export class VaultAccessControlService implements IVaultAccessControl {
  constructor(
    private readonly vaultRegistry: IVaultRegistry,
    private readonly shareRegistry: IVaultShareRegistry,
    private readonly userRepository: IUserRepository,
    private readonly logger: ILogger,
    private readonly auditService?: IAuditService,
  ) {}

  /**
   * Checks if the user has read access to the vault.
   * Owner always has read access. Users with "read" or "write" shares have read access.
   * Throws VaultAccessDeniedError if the user has no access.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async checkReadAccess(vaultId: string, userId: string): Promise<void> {
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    // Owner has full access
    if (entry.ownerId === userId) {
      return
    }

    // Check shares
    const shares = await this.shareRegistry.getSharesForVault(vaultId)
    const userShare = shares.find((s) => s.userId === userId)

    if (userShare === undefined) {
      throw new VaultAccessDeniedError(vaultId, userId, 'read')
    }

    // Both "read" and "write" shares grant read access
    return
  }

  /**
   * Checks if the user has write access to the vault.
   * Owner always has write access. Only users with "write" shares have write access.
   * Throws VaultAccessDeniedError if the user lacks write permission.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async checkWriteAccess(vaultId: string, userId: string): Promise<void> {
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    // Owner has full access
    if (entry.ownerId === userId) {
      return
    }

    // Check shares
    const shares = await this.shareRegistry.getSharesForVault(vaultId)
    const userShare = shares.find((s) => s.userId === userId)

    if (userShare === undefined) {
      throw new VaultAccessDeniedError(vaultId, userId, 'write')
    }

    if (userShare.permission !== 'write') {
      throw new VaultAccessDeniedError(vaultId, userId, 'write')
    }

    return
  }

  /**
   * Checks if the user owns the vault.
   * Only the owner passes; shares of any permission do not grant ownership.
   * Throws VaultAccessDeniedError if the caller is not the owner.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async checkOwnerAccess(vaultId: string, userId: string): Promise<void> {
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    if (entry.ownerId !== userId) {
      throw new VaultAccessDeniedError(vaultId, userId, 'owner')
    }

    return
  }

  /**
   * Returns the owner plus every user with a share on the vault (deduplicated).
   * Used to scope realtime broadcasts (e.g. vault:change) to authorized users only.
   */
  async getUsersWithAccess(vaultId: string): Promise<string[]> {
    return resolveVaultAccessUserIds(vaultId, this.vaultRegistry, this.shareRegistry)
  }

  /**
   * Creates a share for a target user on a vault.
   * Validates:
   * - Target user is not the owner (no self-share).
   * - Target user exists in the user repository.
   * - Vault has not exceeded the maximum share limit (20).
   *
   * Throws InvalidShareTargetError if target is self or non-existent.
   * Throws ShareLimitError if the vault already has 20 shares.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async createShare(vaultId: string, ownerId: string, targetUserId: string, permission: 'read' | 'write'): Promise<void> {
    // Validate vault exists
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    // Reject self-share
    if (ownerId === targetUserId) {
      throw new InvalidShareTargetError('SELF_SHARE', 'Cannot share a vault with yourself')
    }

    // Validate target user exists — try by ID first, then by username
    let targetUser = await this.userRepository.findById(targetUserId)
    if (targetUser === null) {
      targetUser = await this.userRepository.findByUsername(targetUserId)
    }
    if (targetUser === null) {
      throw new InvalidShareTargetError('USER_NOT_FOUND', `Target user not found: ${targetUserId}`)
    }

    // Reject self-share by resolved userId (in case username was passed)
    if (ownerId === targetUser.userId) {
      throw new InvalidShareTargetError('SELF_SHARE', 'Cannot share a vault with yourself')
    }

    // Check share limit
    const existingShares = await this.shareRegistry.getSharesForVault(vaultId)
    if (existingShares.length >= MAX_SHARES_PER_VAULT) {
      throw new ShareLimitError(vaultId, MAX_SHARES_PER_VAULT)
    }

    // Create the share entry (always use the resolved userId)
    const shareEntry: VaultShareEntry = {
      vaultId,
      userId: targetUser.userId,
      permission,
      grantedBy: ownerId,
      grantedAt: new Date().toISOString(),
    }

    await this.shareRegistry.addShare(shareEntry)

    this.logger.info('Vault share created', {
      vaultId,
      ownerId,
      targetUserId: targetUser.userId,
      permission,
    })

    await this.auditService?.log({
      userId: ownerId,
      action: 'VAULT_SHARE_CREATED',
      target: vaultId,
      ipAddress: '0.0.0.0',
      success: true,
      details: JSON.stringify({ targetUserId: targetUser.userId, permission }),
    })
  }

  /**
   * Revokes a share for a target user on a vault.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async revokeShare(vaultId: string, ownerId: string, targetUserId: string): Promise<void> {
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    await this.shareRegistry.removeShare(vaultId, targetUserId)

    this.logger.info('Vault share revoked', {
      vaultId,
      ownerId,
      targetUserId,
    })

    await this.auditService?.log({
      userId: ownerId,
      action: 'VAULT_SHARE_REVOKED',
      target: vaultId,
      ipAddress: '0.0.0.0',
      success: true,
      details: JSON.stringify({ targetUserId }),
    })
  }

  /**
   * Updates the permission level of an existing share.
   * Throws VaultNotFoundError if the vault does not exist in the registry.
   */
  async updateSharePermission(vaultId: string, ownerId: string, targetUserId: string, permission: 'read' | 'write'): Promise<void> {
    const entry = this.vaultRegistry.findById(vaultId)
    if (entry === null) {
      throw new VaultNotFoundError(vaultId)
    }

    await this.shareRegistry.updatePermission(vaultId, targetUserId, permission)

    this.logger.info('Vault share permission updated', {
      vaultId,
      ownerId,
      targetUserId,
      permission,
    })

    await this.auditService?.log({
      userId: ownerId,
      action: 'VAULT_SHARE_UPDATED',
      target: vaultId,
      ipAddress: '0.0.0.0',
      success: true,
      details: JSON.stringify({ targetUserId, permission }),
    })
  }
}
