// Import Service — handles file and folder import into vaults

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createWriteStream } from 'node:fs'
import type { ILogger } from '../logger/index.js'
import type { IConfigService } from '../config/index.js'
import type { IVaultManager } from '../vault/index.js'
import { validateFilePath, assertRealPathInsideVault } from '../vault/index.js'
import { VaultNotFoundError } from '../business/index.js'

// --- Custom Errors ---

/**
 * Thrown when a filename is invalid (empty, too long, or contains path separators).
 */
export class InvalidFilenameError extends Error {
  public readonly code = 'INVALID_FILENAME'

  constructor(message: string) {
    super(message)
    this.name = 'InvalidFilenameError'
  }
}

/**
 * Thrown when a file exceeds the maximum allowed size.
 */
export class FileTooLargeError extends Error {
  public readonly code = 'FILE_TOO_LARGE'

  constructor(message: string) {
    super(message)
    this.name = 'FileTooLargeError'
  }
}

/**
 * Thrown when a file or folder with the same name already exists at the target location.
 */
export class FileConflictError extends Error {
  public readonly code = 'FILE_CONFLICT'

  constructor(message: string) {
    super(message)
    this.name = 'FileConflictError'
  }
}

/**
 * Thrown when a folder import exceeds the maximum nesting depth.
 */
export class DepthExceededError extends Error {
  public readonly code = 'DEPTH_EXCEEDED'

  constructor(message: string) {
    super(message)
    this.name = 'DepthExceededError'
  }
}

/**
 * Thrown when a folder import exceeds the maximum number of files.
 */
export class FileCountExceededError extends Error {
  public readonly code = 'FILE_COUNT_EXCEEDED'

  constructor(message: string) {
    super(message)
    this.name = 'FileCountExceededError'
  }
}

// --- Interfaces ---

export interface UploadedFile {
  name: string           // Original filename
  relativePath: string   // Relative path (for folder imports)
  size: number           // File size in bytes
  stream: ReadableStream // File content stream
}

/** What to do with an import target that already exists: refuse the whole import, leave it, or replace it. */
export type ImportConflictPolicy = 'fail' | 'skip' | 'overwrite'

/** Outcome of an import: how many files were written (incl. replaced) and how many were left alone. */
export interface ImportResult {
  imported: number
  skipped: number
  overwritten: number
}

export interface IImportService {
  /** `targetDir` is a vault-relative folder ('' = vault root) the file is written into. */
  importFile(vaultId: string, file: UploadedFile, onConflict?: ImportConflictPolicy, targetDir?: string): Promise<ImportResult>
  /** `targetDir` is a vault-relative folder ('' = vault root) the files' relative paths are placed under. */
  importFolder(vaultId: string, files: UploadedFile[], onConflict?: ImportConflictPolicy, targetDir?: string): Promise<ImportResult>
}

// --- Implementation ---

/**
 * Reads the optional `targetDir` form field: the vault-relative folder an import is placed in.
 * Absent or empty means the vault root (''). Returns undefined for an invalid value: not a string,
 * longer than 1000 characters, a NUL byte, an absolute path or a `.`/`..`/empty segment.
 */
export function parseImportTargetDir(value: unknown): string | undefined {
  if (value === undefined || value === '') return ''
  if (typeof value !== 'string' || value.length > 1000 || value.includes('\0')) return undefined
  const trimmed = value.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (trimmed === '') return ''
  if (value.startsWith('/') || value.startsWith('\\')) return undefined
  const segments = trimmed.split('/')
  return segments.some((segment) => segment === '' || segment === '.' || segment === '..') ? undefined : trimmed
}

/** Places a relative path under a target folder ('' = vault root). */
function joinTargetDir(targetDir: string, relativePath: string): string {
  return targetDir === '' ? relativePath : `${targetDir}/${relativePath}`
}

export class ImportService implements IImportService {
  constructor(
    private readonly vaultManager: IVaultManager,
    private readonly configService: IConfigService,
    private readonly logger: ILogger,
  ) {}

  /**
   * Imports a single file into a vault at the root level.
   *
   * Steps:
   * 1. Validate vault exists
   * 2. Validate filename (1-255 chars, no path separators)
   * 3. Validate file size (≤ maxImportFileSize from config)
   * 4. Check for name conflict at root level
   * 5. Write file to vault storage; on failure, clean up partial file
   */
  async importFile(vaultId: string, file: UploadedFile, onConflict: ImportConflictPolicy = 'fail', targetDir = ''): Promise<ImportResult> {
    // 1. Validate vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    // 2. Validate filename
    this.validateFilename(file.name)

    // 3. Validate file size
    const maxFileSize = this.configService.getServerConfig().maxImportFileSize
    if (file.size > maxFileSize) {
      throw new FileTooLargeError(
        `File exceeds maximum size of ${Math.floor(maxFileSize / (1024 * 1024))} MB`,
      )
    }

    // 4. Check for name conflict in the target folder
    const targetPath = await this.resolveContained(vaultId, vault.info.path, joinTargetDir(targetDir, file.name))
    const existing = await this.statTarget(targetPath)
    if (existing === 'directory') {
      throw new FileConflictError(`A folder named '${file.name}' already exists at the target location`)
    }
    if (existing === 'file') {
      if (onConflict === 'skip') {
        this.logger.info('File import skipped, target exists', { vaultId, filename: file.name })
        return { imported: 0, skipped: 1, overwritten: 0 }
      }
      if (onConflict === 'fail') {
        throw new FileConflictError(`A file named '${file.name}' already exists at the target location`)
      }
    }

    // 5. Write file to vault storage (temp file, then rename: an existing target is never half-written)
    this.logger.debug('Importing file', { vaultId, filename: file.name, size: file.size })
    if (targetDir !== '') await fs.mkdir(path.dirname(targetPath), { recursive: true })

    const tempPath = this.tempPathFor(targetPath)
    try {
      await this.writeStream(file, tempPath)
      await fs.rename(tempPath, targetPath)
    } catch (error) {
      // Clean up partial file on failure
      this.logger.error('File import failed, cleaning up partial file', {
        vaultId,
        filename: file.name,
        error: error instanceof Error ? error.message : String(error),
      })
      try {
        await fs.unlink(tempPath)
      } catch {
        // Ignore cleanup errors — file may not have been created
      }
      throw error
    }

    this.logger.info('File imported successfully', { vaultId, filename: file.name, size: file.size })
    return { imported: 1, skipped: 0, overwritten: existing === 'file' ? 1 : 0 }
  }

  /**
   * Imports a folder (multiple files with relative paths) into a vault.
   *
   * Steps:
   * 1. Validate vault exists
   * 2. Validate file count (≤ maxImportFiles from config)
   * 3. Validate depth (≤ maxImportDepth levels) for each file's relativePath
   * 4. Check for name conflicts at all target paths before writing
   * 5. Create directory structure preserving relative paths, including empty subfolders
   * 6. Track all created paths; on failure, remove them in reverse order (files first, then directories)
   */
  async importFolder(
    vaultId: string,
    pickedFiles: UploadedFile[],
    onConflict: ImportConflictPolicy = 'fail',
    targetDir = '',
  ): Promise<ImportResult> {
    // 1. Validate vault exists
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new VaultNotFoundError(vaultId)
    }

    const config = this.configService.getServerConfig()
    const maxFiles = config.maxImportFiles
    const maxDepth = config.maxImportDepth

    // 2. Validate file count
    if (pickedFiles.length > maxFiles) {
      throw new FileCountExceededError(
        `Folder contains ${pickedFiles.length} files, exceeding the maximum of ${maxFiles} files`,
      )
    }

    // 3. Validate depth for each file's relativePath
    for (const file of pickedFiles) {
      const segments = file.relativePath.split('/').filter((s) => s.length > 0)
      if (segments.length > maxDepth) {
        throw new DepthExceededError(
          `Folder exceeds maximum nesting depth of ${maxDepth} levels`,
        )
      }
    }

    // Everything below works on paths inside the target folder (the depth limit above counts the picked folder only)
    const files = targetDir === ''
      ? pickedFiles
      : pickedFiles.map((file) => ({ ...file, relativePath: joinTargetDir(targetDir, file.relativePath) }))

    // 4. Check for name conflicts at all target paths before writing
    const toWrite: Array<{ file: UploadedFile; targetPath: string; replaces: boolean }> = []
    let skipped = 0
    for (const file of files) {
      const targetPath = await this.resolveContained(vaultId, vault.info.path, file.relativePath)
      const existing = await this.statTarget(targetPath)
      if (existing === 'directory') {
        // A folder is never replaced by a file, whatever the policy says
        throw new FileConflictError(`A folder already exists at '${file.relativePath}'`)
      }
      if (existing === 'file') {
        if (onConflict === 'skip') {
          skipped++
          continue
        }
        if (onConflict === 'fail') {
          throw new FileConflictError(`A file or folder already exists at '${file.relativePath}'`)
        }
      }
      toWrite.push({ file, targetPath, replaces: existing === 'file' })
    }

    // Also check if any intermediate directories conflict with existing files
    const allDirs = this.extractDirectories(files)
    for (const dir of allDirs) {
      const dirPath = await this.resolveContained(vaultId, vault.info.path, dir)
      try {
        const stat = await fs.stat(dirPath)
        if (!stat.isDirectory()) {
          throw new FileConflictError(
            `A file already exists at '${dir}' where a directory is needed`,
          )
        }
      } catch (error) {
        if (error instanceof FileConflictError) {
          throw error
        }
        // Path doesn't exist — expected
      }
    }

    // 5. Create directory structure and write files, tracking all created paths
    const createdFiles: string[] = []
    const createdDirs: string[] = []
    let stagedForCleanup: Array<{ tempPath: string }> = []

    try {
      // Create all needed directories first
      const dirsToCreate = this.extractDirectories(files)
      for (const dir of dirsToCreate) {
        const dirPath = await this.resolveContained(vaultId, vault.info.path, dir)
        // Check if directory already exists before tracking it as created
        let existed = false
        try {
          await fs.lstat(dirPath)
          existed = true
        } catch {
          // Doesn't exist yet
        }

        await fs.mkdir(dirPath, { recursive: true })

        if (!existed) {
          createdDirs.push(dirPath)
        }
      }

      // Stage every file next to its target; only when all of them arrived are they moved into place,
      // so a failure never leaves an existing file half-replaced.
      const staged: Array<{ tempPath: string; targetPath: string; replaces: boolean }> = []
      stagedForCleanup = staged
      for (const { file, targetPath, replaces } of toWrite) {
        const tempPath = this.tempPathFor(targetPath)
        staged.push({ tempPath, targetPath, replaces })
        await this.writeStream(file, tempPath)
      }
      for (const { tempPath, targetPath, replaces } of staged) {
        await fs.rename(tempPath, targetPath)
        // Rollback removes only files this import created; a replaced original must never be deleted
        if (!replaces) createdFiles.push(targetPath)
      }
    } catch (error) {
      // 6. On failure, remove all created items in reverse order (files first, then directories)
      this.logger.error('Folder import failed, rolling back', {
        vaultId,
        filesCreated: createdFiles.length,
        dirsCreated: createdDirs.length,
        error: error instanceof Error ? error.message : String(error),
      })

      // Staged files that were not moved into place yet
      for (const { tempPath } of stagedForCleanup) {
        try {
          await fs.unlink(tempPath)
        } catch {
          // Ignore cleanup errors — the temp file may not exist (anymore)
        }
      }

      // Remove files first (in reverse order)
      for (let i = createdFiles.length - 1; i >= 0; i--) {
        try {
          await fs.unlink(createdFiles[i]!)
        } catch {
          // Ignore cleanup errors
        }
      }

      // Remove directories in reverse order (deepest first)
      const sortedDirs = [...createdDirs].sort((a, b) => b.length - a.length)
      for (const dir of sortedDirs) {
        try {
          await fs.rmdir(dir)
        } catch {
          // Ignore cleanup errors — directory may not be empty or may not exist
        }
      }

      throw error
    }

    this.logger.info('Folder imported successfully', {
      vaultId,
      filesImported: toWrite.length,
      filesSkipped: skipped,
      dirsCreated: createdDirs.length,
    })
    return {
      imported: toWrite.length,
      skipped,
      overwritten: toWrite.filter((entry) => entry.replaces).length,
    }
  }

  /** Classifies an existing target. A dangling symlink counts as a file (lstat), so it is a conflict too. */
  private async statTarget(targetPath: string): Promise<'none' | 'file' | 'directory'> {
    try {
      const stat = await fs.lstat(targetPath)
      return stat.isDirectory() ? 'directory' : 'file'
    } catch (error) {
      // Only ENOENT proves the target is absent; a failed read (EPERM/EBUSY) must not look like "free"
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'none'
      throw error
    }
  }

  private tempPathFor(targetPath: string): string {
    // Short fixed-length name: the target's own name can already be 255 characters long
    return path.join(path.dirname(targetPath), `.import-${randomBytes(8).toString('hex')}.tmp`)
  }

  private async writeStream(file: UploadedFile, destination: string): Promise<void> {
    const nodeReadable = Readable.fromWeb(file.stream as import('node:stream/web').ReadableStream)
    await pipeline(nodeReadable, createWriteStream(destination))
  }

  /**
   * Lexical check plus symlink-aware containment (also for not-yet-existing targets).
   * Throws PathTraversalError carrying only the relative path, never the server path.
   * shortcut: check-then-write is not atomic (TOCTOU), same as the other vault writers.
   */
  private async resolveContained(vaultId: string, vaultPath: string, relativePath: string): Promise<string> {
    const resolved = validateFilePath(vaultPath, relativePath)
    await assertRealPathInsideVault(vaultPath, resolved, { vaultId, requestedPath: relativePath, logger: this.logger })
    return resolved
  }

  /**
   * Extracts all unique directory paths from the files' relative paths.
   * Returns them sorted by depth (shallowest first) to ensure parent dirs are created first.
   */
  private extractDirectories(files: UploadedFile[]): string[] {
    const dirs = new Set<string>()

    for (const file of files) {
      const segments = file.relativePath.split('/').filter((s) => s.length > 0)
      // All segments except the last one (which is the filename) form directory paths
      for (let i = 1; i < segments.length; i++) {
        dirs.add(segments.slice(0, i).join('/'))
      }
    }

    // Sort by depth (shallowest first)
    return Array.from(dirs).sort((a, b) => {
      const depthA = a.split('/').length
      const depthB = b.split('/').length
      if (depthA !== depthB) return depthA - depthB
      return a.localeCompare(b)
    })
  }

  /**
   * Validates a filename:
   * - Must be 1-255 characters
   * - Must not contain path separators (/ or \)
   */
  private validateFilename(name: string): void {
    if (!name || name.length === 0) {
      throw new InvalidFilenameError('Filename must not be empty')
    }

    if (name.length > 255) {
      throw new InvalidFilenameError('Filename must not exceed 255 characters')
    }

    if (name.includes('/') || name.includes('\\')) {
      throw new InvalidFilenameError('Filename must not contain path separators')
    }
  }
}
