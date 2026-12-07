// Vault Access Layer — VaultReader, VaultManager, utilities

import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { VaultConfig } from '../config/index.js'

/**
 * Generates a stable vault ID from an absolute path using SHA-256.
 * Returns the first 12 hex characters of the hash of the normalized path.
 */
export function generateVaultId(absolutePath: string): string {
  return crypto.createHash('sha256')
    .update(path.normalize(absolutePath))
    .digest('hex')
    .substring(0, 12)
}

/**
 * Resolves a unique vault name from a directory name.
 * Truncates to 128 characters and appends a numeric suffix if the name
 * already exists in the provided set (e.g. "Vault", "Vault-2", "Vault-3").
 */
export function resolveVaultName(dirName: string, existingNames: Set<string>): string {
  const baseName = dirName.substring(0, 128)
  let candidate = baseName
  let counter = 2
  while (existingNames.has(candidate)) {
    candidate = `${baseName}-${counter++}`
  }
  return candidate
}

/**
 * Custom error thrown when a path traversal attempt is detected.
 */
export class PathTraversalError extends Error {
  constructor(public readonly rawPath: string) {
    super(`Path traversal detected: ${rawPath}`)
    this.name = 'PathTraversalError'
  }
}

/**
 * Computes an ETag for file content using SHA-256.
 * Returns the first 16 hex characters of the hash.
 */
export function computeEtag(content: Buffer): string {
  return crypto.createHash('sha256')
    .update(content)
    .digest('hex')
    .substring(0, 16)
}

/**
 * Checks whether a buffer contains binary content by scanning the first 8 KB for null bytes.
 * Returns true if any null byte is found within the sample window.
 */
export function isBinaryContent(buffer: Buffer): boolean {
  const sampleSize = Math.min(buffer.length, 8192)
  for (let i = 0; i < sampleSize; i++) {
    if (buffer[i] === 0) return true
  }
  return false
}

/**
 * True when one segment of a vault-relative path names the git directory.
 *
 * The vault directory is also the Git-Sync working tree, so `.git/config`
 * (`core.fsmonitor`, `core.sshCommand`, `url.<x>.insteadOf`) would run commands
 * or redirect credentials on the server's next git call, and reading it can
 * leak a remote's token. Matching follows git's own `is_ntfs_dotgit` rules,
 * because the server may run on Windows: case-insensitive, trailing dots and
 * spaces ignored, an NTFS stream suffix (`.git::$INDEX_ALLOCATION`) ignored,
 * and the 8.3 short name `git~1`. Both separators are split regardless of OS.
 */
export function isGitMetadataPath(relativePath: string): boolean {
  return relativePath.split(/[\\/]/).some((segment) => {
    const name = segment.split(':')[0]!.replace(/[. ]+$/, '').toLowerCase()
    return name === '.git' || name === 'git~1'
  })
}

/**
 * Validates and resolves a raw file path against a vault root directory.
 * URL-decodes the path, normalizes it, rejects absolute paths, null bytes and
 * any `.git` segment (see `isGitMetadataPath`), and ensures the resolved path
 * stays within the vault root.
 * Throws PathTraversalError on any violation.
 */
export function validateFilePath(vaultAbsolutePath: string, rawFilePath: string): string {
  const decoded = decodeURIComponent(rawFilePath)
  const normalized = path.normalize(decoded)

  // Reject absolute paths, null bytes and the git directory
  if (path.isAbsolute(normalized) || normalized.includes('\0') || isGitMetadataPath(normalized)) {
    throw new PathTraversalError(rawFilePath)
  }

  const resolved = path.resolve(vaultAbsolutePath, normalized)

  // Ensure the resolved path is within the vault root (prefix check with separator)
  if (!resolved.startsWith(vaultAbsolutePath + path.sep)) {
    throw new PathTraversalError(rawFilePath)
  }

  return resolved
}

/**
 * Cache of vault root → its symlink-free real path.
 *
 * A vault root does not move while the server runs, and resolving it on every
 * file operation would double the syscall cost of the check for no gain.
 * Only successful resolutions are cached: a root that does not exist yet must
 * be re-resolved once it does, otherwise a symlinked root created later would
 * be compared against its unresolved literal path and reject every file in it.
 */
const vaultRootRealPathCache = new Map<string, string>()

/**
 * Clears the vault-root realpath cache.
 * Only relevant when a vault directory is replaced at the same absolute path
 * (tests, vault deletion followed by re-creation) — real paths are otherwise
 * stable for the lifetime of the process.
 */
export function clearVaultRootRealPathCache(): void {
  vaultRootRealPathCache.clear()
}

/** Context for the symlink guard's warning log — makes a hit visible in operation. */
export interface RealPathCheckContext {
  vaultId: string
  /** The relative path as requested by the client, for the log and the thrown error. */
  requestedPath: string
  logger?: ILogger
}

/**
 * Compares two absolute paths for containment.
 * Windows path comparison is case-insensitive (and `realpath` may hand back a
 * different case than the caller used), so both sides are folded there.
 */
function isInsideRoot(realRoot: string, realTarget: string): boolean {
  const fold = (value: string) => (process.platform === 'win32' ? value.toLowerCase() : value)
  const root = fold(realRoot.endsWith(path.sep) ? realRoot.slice(0, -1) : realRoot)
  const target = fold(realTarget)
  return target === root || target.startsWith(root + path.sep)
}

/**
 * Resolves the real path of the vault root, caching the result.
 * Falls back to the literal path when the root does not exist — the caller's
 * own filesystem access will fail with a proper ENOENT a moment later.
 */
async function resolveVaultRootRealPath(vaultAbsolutePath: string): Promise<string> {
  const cached = vaultRootRealPathCache.get(vaultAbsolutePath)
  if (cached !== undefined) return cached

  try {
    const real = await fs.realpath(vaultAbsolutePath)
    vaultRootRealPathCache.set(vaultAbsolutePath, real)
    return real
  } catch {
    return path.resolve(vaultAbsolutePath)
  }
}

/**
 * Resolves symlinks in `target` even when `target` itself does not exist yet.
 * Walks up to the nearest existing ancestor, resolves that, and re-appends the
 * missing segments — writes create their file (and sometimes its parent
 * directories) only after the check has run.
 */
async function realPathAllowingMissing(target: string): Promise<string> {
  const missingSegments: string[] = []
  let current = path.resolve(target)

  for (;;) {
    try {
      const real = await fs.realpath(current)
      return missingSegments.length > 0 ? path.join(real, ...missingSegments) : real
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      // ENOTDIR: a path component is a regular file. The caller's own access
      // will fail on that too, but the ancestor still has to be checked.
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error

      const parent = path.dirname(current)
      if (parent === current) return path.resolve(target) // reached the filesystem root
      missingSegments.unshift(path.basename(current))
      current = parent
    }
  }
}

/**
 * Asserts that `resolvedPath` still lies inside the vault once every symlink
 * on the way has been resolved. Throws PathTraversalError otherwise.
 *
 * `validateFilePath()` is a pure string check: a symlink *inside* the vault
 * (`notes/x -> /app/data`) passes it, because `notes/x/sessions/a.json`
 * resolves inside the root as a string — and `readFile`/`stat`/`open` then
 * follow the link out of the vault. This is the filesystem-level counterpart,
 * async by necessity, and therefore applied at the points that actually touch
 * the disk rather than at all 34 `validateFilePath()` call sites.
 *
 * Both sides are resolved: `dataDir` regularly sits behind a symlink or bind
 * mount (Docker, NAS), and comparing a resolved child against an unresolved
 * root would reject every single file.
 */
export async function assertRealPathInsideVault(
  vaultAbsolutePath: string,
  resolvedPath: string,
  context: RealPathCheckContext,
): Promise<void> {
  const realRoot = await resolveVaultRootRealPath(vaultAbsolutePath)
  const realTarget = await realPathAllowingMissing(resolvedPath)

  if (!isInsideRoot(realRoot, realTarget)) {
    context.logger?.warn('Blocked symlink escape from vault', {
      vaultId: context.vaultId,
      requestedPath: context.requestedPath,
      realTarget,
      realRoot,
    })
    throw new PathTraversalError(context.requestedPath)
  }

  // A symlink inside the vault (e.g. pulled in by Git Sync) can point at `.git`
  // while the requested path has no `.git` segment of its own.
  if (isGitMetadataPath(path.relative(realRoot, realTarget))) {
    context.logger?.warn('Blocked access to git metadata via symlink', {
      vaultId: context.vaultId,
      requestedPath: context.requestedPath,
    })
    throw new PathTraversalError(context.requestedPath)
  }
}

// --- Data Models ---

export interface DirectoryTree {
  name: string
  type: 'directory' | 'file'
  path: string         // Relative path from vault root
  children?: DirectoryTree[]
  size?: number        // For type === 'file': file size in bytes
  itemCount?: number   // For type === 'directory': count of direct children
  mtime?: number       // For type === 'file': last-modified time, unix ms
  ctime?: number       // For type === 'file': creation time, unix ms (falls back to mtime on filesystems without birthtime)
}

export interface FileContent {
  path: string         // Relative path from vault root
  name: string
  content: string      // UTF-8 decoded text (empty when isBinary === true)
  size: number         // Original file size in bytes
  encoding: 'utf-8'
  isBinary: boolean
  isTruncated: boolean
  etag: string         // SHA-256 first 16 hex chars of file content
}

// --- IVaultReader Interface ---

export interface IVaultReader {
  readDirectory(absolutePath: string, maxDepth: number): Promise<DirectoryTree>
  readFile(absolutePath: string, maxSize: number, vault: VaultLocation): Promise<FileContent>
}

/** Identifies the vault a file operation must stay inside. */
export interface VaultLocation {
  vaultId: string
  /** Absolute path of the vault root directory (may itself be a symlink). */
  rootPath: string
}

// --- VaultReader Implementation ---

export class VaultReader implements IVaultReader {
  constructor(private readonly logger?: ILogger) {}

  /**
   * Recursively reads a directory structure from the filesystem.
   * Sorts entries: directories first, then files, case-insensitive alphabetical.
   * Populates `itemCount` for directories and `size` for files.
   * Stops recursion at `maxDepth` (0 = only the root directory itself, no children).
   */
  async readDirectory(absolutePath: string, maxDepth: number): Promise<DirectoryTree> {
    const rootTree = await this.scanDirectory(absolutePath, absolutePath, maxDepth, 0)
    return rootTree
  }

  /**
   * Reads a file up to `maxSize` bytes.
   * Detects binary content via `isBinaryContent`.
   * Sets `isTruncated` if the file exceeds `maxSize`.
   * Decodes content as UTF-8 (empty string for binary files).
   * Computes an ETag from the raw file content bytes.
   *
   * `vault` locates the vault the file must stay inside: before any filesystem
   * access, the file's real path is checked against the vault root, so a
   * symlink inside the vault cannot be used to read a file outside of it.
   * `stat`, `open` and `readFile` all follow symlinks — the string-level
   * `validateFilePath()` the caller ran cannot see that.
   */
  async readFile(absolutePath: string, maxSize: number, vault: VaultLocation): Promise<FileContent> {
    await assertRealPathInsideVault(vault.rootPath, absolutePath, {
      vaultId: vault.vaultId,
      requestedPath: path.relative(vault.rootPath, absolutePath).replaceAll('\\', '/'),
      ...(this.logger ? { logger: this.logger } : {}),
    })

    const stat = await fs.stat(absolutePath)
    const fileSize = stat.size
    const isTruncated = fileSize > maxSize
    const bytesToRead = isTruncated ? maxSize : fileSize

    let buffer: Buffer

    if (bytesToRead === 0) {
      buffer = Buffer.alloc(0)
    } else {
      const fileHandle = await fs.open(absolutePath, 'r')
      try {
        buffer = Buffer.alloc(bytesToRead)
        await fileHandle.read(buffer, 0, bytesToRead, 0)
      } finally {
        await fileHandle.close()
      }
    }

    const isBinary = isBinaryContent(buffer)
    const etag = computeEtag(buffer)

    return {
      path: path.basename(absolutePath), // Will be overridden by caller with relative path
      name: path.basename(absolutePath),
      content: isBinary ? '' : buffer.toString('utf-8'),
      size: fileSize,
      encoding: 'utf-8',
      isBinary,
      isTruncated,
      etag,
    }
  }

  private async scanDirectory(
    dirPath: string,
    rootPath: string,
    maxDepth: number,
    currentDepth: number,
  ): Promise<DirectoryTree> {
    const dirName = path.basename(dirPath)
    const relativePath = path.relative(rootPath, dirPath).replaceAll('\\', '/')

    const node: DirectoryTree = {
      name: dirName,
      type: 'directory',
      path: relativePath || '',
    }

    // If we've reached maxDepth, don't recurse into children
    if (currentDepth >= maxDepth) {
      // Still read the directory to get itemCount
      try {
        const entries = await fs.readdir(dirPath, { withFileTypes: true })
        // Exclude hidden entries (starting with .) from the count — like Obsidian
        node.itemCount = entries.filter((e) =>
          !e.name.startsWith('.')
        ).length
      } catch {
        node.itemCount = 0
      }
      return node
    }

    const entries = await fs.readdir(dirPath, { withFileTypes: true })
    const children: DirectoryTree[] = []

    // Separate directories and files, filtering out hidden entries (dot-prefixed)
    const directories: { name: string; dirent: import('node:fs').Dirent }[] = []
    const files: { name: string; dirent: import('node:fs').Dirent }[] = []

    for (const entry of entries) {
      // Skip hidden entries (e.g. .obsidian, .slatebase) — like Obsidian
      if (entry.name.startsWith('.')) {
        continue
      }
      if (entry.isDirectory()) {
        directories.push({ name: entry.name, dirent: entry })
      } else if (entry.isFile()) {
        files.push({ name: entry.name, dirent: entry })
      }
    }

    // Sort: case-insensitive alphabetical
    const caseInsensitiveSort = (a: { name: string }, b: { name: string }) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase())

    directories.sort(caseInsensitiveSort)
    files.sort(caseInsensitiveSort)

    // Process directories first
    for (const dir of directories) {
      const childPath = path.join(dirPath, dir.name)
      const childTree = await this.scanDirectory(childPath, rootPath, maxDepth, currentDepth + 1)
      children.push(childTree)
    }

    // Then process files
    for (const file of files) {
      const filePath = path.join(dirPath, file.name)
      const relativFilePath = path.relative(rootPath, filePath).replaceAll('\\', '/')
      try {
        const stat = await fs.stat(filePath)
        children.push({
          name: file.name,
          type: 'file',
          path: relativFilePath,
          size: stat.size,
          mtime: stat.mtimeMs,
          // Some filesystems (notably ext4 without birthtime support) report birthtime as epoch 0 — fall back to mtime rather than lying with a 1970 creation date.
          ctime: stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs,
        })
      } catch {
        // Skip files that can't be stat'd
        children.push({
          name: file.name,
          type: 'file',
          path: relativFilePath,
          size: 0,
        })
      }
    }

    node.children = children
    node.itemCount = children.length

    return node
  }
}

// --- Vault Data Models ---

export interface VaultInfo {
  id: string           // SHA-256-Hash (12 Hex-Zeichen) des normalisierten Pfades
  name: string         // Aus Verzeichnisname abgeleitet, max. 128 Zeichen, eindeutig
  path: string         // Absoluter Pfad (nur intern, nicht in API-Response)
  status: 'loaded' | 'error'
  errorMessage?: string
  ownerId?: string     // User ID of the vault owner
  permission?: 'owner' | 'read' | 'write'  // Access level for the requesting user
}

export interface Vault {
  info: VaultInfo
}

// --- IVaultManager Interface ---

export interface IVaultManager {
  loadVaults(configs: VaultConfig[]): Promise<void>
  getVault(vaultId: string): Vault | null
  getAllVaults(): Vault[]
  addVault(vault: Vault): void
  removeVault(vaultId: string): void
}

// --- VaultManager Implementation ---

export class VaultManager implements IVaultManager {
  private readonly vaults: Map<string, Vault> = new Map()

  constructor(
    private readonly logger: ILogger,
  ) {}

  /**
   * Loads vaults from the provided configurations.
   * For each config: validates path exists, generates ID, resolves name (deduplication),
   * and stores the Vault in memory.
   * On error: logs and skips (graceful degradation).
   * Logs a warning if no vaults are configured.
   */
  async loadVaults(configs: VaultConfig[]): Promise<void> {
    if (configs.length === 0) {
      this.logger.warn('No vaults configured')
      return
    }

    const existingNames = new Set<string>()

    for (const config of configs) {
      const absolutePath = path.resolve(config.path)

      try {
        // 1. Validate path exists
        await fs.access(absolutePath)

        // 2. Generate stable vault ID
        const id = generateVaultId(absolutePath)

        // 3. Resolve unique name (use config.name override or directory basename)
        const dirName = config.name ?? path.basename(absolutePath)
        const name = resolveVaultName(dirName, existingNames)
        existingNames.add(name)

        // 4. Store vault
        const vault: Vault = {
          info: {
            id,
            name,
            path: absolutePath,
            status: 'loaded',
          },
        }

        this.vaults.set(id, vault)
        this.logger.info('Vault loaded', { vaultId: id, name, path: absolutePath })
      } catch (error) {
        // Graceful degradation: log error and skip this vault
        const message = error instanceof Error ? error.message : String(error)
        this.logger.error('Failed to load vault', { path: absolutePath, error: message })
      }
    }
  }

  /**
   * Adds a vault to the in-memory map.
   * Used by VaultService when creating new vaults dynamically.
   */
  addVault(vault: Vault): void {
    this.vaults.set(vault.info.id, vault)
    this.logger.info('Vault added to manager', { vaultId: vault.info.id, name: vault.info.name })
  }

  /**
   * Removes a vault from the in-memory map.
   * Used by VaultService when deleting vaults.
   */
  removeVault(vaultId: string): void {
    this.vaults.delete(vaultId)
    this.logger.info('Vault removed from manager', { vaultId })
  }

  /**
   * Returns a vault by its ID, or null if not found.
   */
  getVault(vaultId: string): Vault | null {
    return this.vaults.get(vaultId) ?? null
  }

  /**
   * Returns all successfully loaded vaults.
   */
  getAllVaults(): Vault[] {
    return Array.from(this.vaults.values())
  }
}
