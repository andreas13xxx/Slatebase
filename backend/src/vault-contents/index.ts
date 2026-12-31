// Vault Contents — bulk read of a vault's Markdown notes.
//
// The Obsidian plugin compat layer needs the text of every note at startup:
// plugins such as Tasks only read a file whose `metadataCache.getFileCache()`
// already reports list items, so the browser-side cache must be filled before
// they index. One request instead of one per note keeps this off the rate
// limiter and fast on vaults with hundreds of notes.

import type { DirectoryTree, FileContent } from '../vault/index.js'
import type { ILogger } from '../logger/index.js'

/** One Markdown note and its text. */
export interface MarkdownFileEntry {
  /** Path relative to the vault root, `/`-separated. */
  path: string
  content: string
}

/** Result of {@link IMarkdownContentService.getMarkdownContents}. */
export interface MarkdownContentsResult {
  /** Notes read, sorted by path. */
  files: MarkdownFileEntry[]
  /** True when a limit stopped the read before every note was included. */
  truncated: boolean
  /** Notes left out because they were too large, binary or unreadable. */
  skipped: number
}

/** Limits for one bulk read. */
export interface MarkdownContentLimits {
  /** Highest number of notes returned. */
  maxFiles: number
  /** Highest sum of note sizes in bytes. */
  maxTotalBytes: number
  /** Notes read at the same time. */
  concurrency: number
}

/** Defaults: generous for a personal vault, bounded for the browser holding the result. */
export const DEFAULT_MARKDOWN_CONTENT_LIMITS: MarkdownContentLimits = {
  maxFiles: 10_000,
  maxTotalBytes: 32 * 1024 * 1024,
  concurrency: 16,
}

/** The vault operations this service needs (a subset of `IVaultService`). */
export interface IMarkdownVaultSource {
  getVaultTree(vaultId: string): DirectoryTree | Promise<DirectoryTree>
  getFileContent(vaultId: string, filePath: string): Promise<FileContent>
}

/** Reads all Markdown notes of a vault in one go. */
export interface IMarkdownContentService {
  /**
   * Returns the text of every visible `.md` note of the vault (dot-prefixed paths are
   * hidden by the tree and so never included), within the configured limits.
   *
   * @throws VaultNotFoundError - Vault does not exist
   */
  getMarkdownContents(vaultId: string): Promise<MarkdownContentsResult>
}

/** Collects the paths of all `.md` files in a directory tree. */
export function collectMarkdownPaths(tree: DirectoryTree): string[] {
  const paths: string[] = []
  const walk = (node: DirectoryTree): void => {
    if (node.type === 'file') {
      if (node.path.toLowerCase().endsWith('.md')) paths.push(node.path)
      return
    }
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  return paths.sort((a, b) => a.localeCompare(b))
}

/**
 * Default implementation: walks the vault tree and reads each note through
 * `getFileContent`, so path validation, symlink containment and the server's
 * `maxFileSize` apply exactly as for a single-file read.
 */
export class MarkdownContentService implements IMarkdownContentService {
  private readonly vaultSource: IMarkdownVaultSource
  private readonly logger: ILogger
  private readonly limits: MarkdownContentLimits

  constructor(vaultSource: IMarkdownVaultSource, logger: ILogger, limits: MarkdownContentLimits = DEFAULT_MARKDOWN_CONTENT_LIMITS) {
    this.vaultSource = vaultSource
    this.logger = logger
    this.limits = limits
  }

  /** @inheritdoc */
  async getMarkdownContents(vaultId: string): Promise<MarkdownContentsResult> {
    const tree = await this.vaultSource.getVaultTree(vaultId)
    const allPaths = collectMarkdownPaths(tree)
    let truncated = allPaths.length > this.limits.maxFiles
    const paths = truncated ? allPaths.slice(0, this.limits.maxFiles) : allPaths

    const results: Array<MarkdownFileEntry | null> = new Array<MarkdownFileEntry | null>(paths.length).fill(null)
    let skipped = 0
    let next = 0
    // Bytes read so far. Once the byte limit is passed no further note is started: the final cut is
    // made in path order below, and every note before it was started earlier, so the result is the same
    // while a vault of 10 000 large notes is no longer held in memory in full.
    let bytesRead = 0
    const worker = async (): Promise<void> => {
      while (next < paths.length) {
        if (bytesRead > this.limits.maxTotalBytes) {
          truncated = true
          return
        }
        const index = next++
        const filePath = paths[index]!
        try {
          const file = await this.vaultSource.getFileContent(vaultId, filePath)
          if (file.isBinary || file.isTruncated) {
            skipped++
            continue
          }
          bytesRead += Buffer.byteLength(file.content, 'utf-8')
          results[index] = { path: filePath, content: file.content }
        } catch (error) {
          skipped++
          this.logger.debug('Markdown bulk read: skipping unreadable note', {
            vaultId,
            filePath,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    const workers = Math.max(1, Math.min(this.limits.concurrency, paths.length))
    await Promise.all(Array.from({ length: workers }, () => worker()))

    // The byte limit is applied in path order after reading, so which notes make the
    // cut does not depend on which read happened to finish first.
    const files: MarkdownFileEntry[] = []
    let totalBytes = 0
    for (const entry of results) {
      if (!entry) continue
      const size = Buffer.byteLength(entry.content, 'utf-8')
      if (totalBytes + size > this.limits.maxTotalBytes) {
        truncated = true
        break
      }
      totalBytes += size
      files.push(entry)
    }

    if (truncated) {
      this.logger.warn('Markdown bulk read hit its limit; plugins see only part of the vault', {
        vaultId,
        notes: allPaths.length,
        returned: files.length,
        maxFiles: this.limits.maxFiles,
        maxTotalBytes: this.limits.maxTotalBytes,
      })
    }

    return { files, truncated, skipped }
  }
}
