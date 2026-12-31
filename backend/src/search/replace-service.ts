import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type {
  IReplaceService,
  IReplaceOptions,
  ReplaceResponse,
  ReplaceFileResult,
  ReplaceFailure,
} from './types.js'
import { validateRegexPattern, compileUserRegex } from './regex-safety.js'
import { parseQueryExpression, replaceTerms } from './query-expression.js'
import { parseSearchQuery } from './query-parser.js'
import { ReplaceValidationError } from './errors.js'

// ─── Constants ───────────────────────────────────────────────────────────────

/** Maximum number of files to process in a single replace operation. */
const MAX_REPLACE_FILES = 100

/** Maximum file size to process (10 MB) — matches SearchService's limit. */
const MAX_FILE_SIZE = 10 * 1024 * 1024

/** Global timeout for a replace operation in milliseconds (30 seconds). */
const GLOBAL_TIMEOUT_MS = 30_000

// ─── ReplaceService Implementation ──────────────────────────────────────────

/**
 * Service for performing text replacements in vault files.
 * Uses atomic writes (temp → rename) per file via IVaultService.saveFile.
 * Processes files sequentially with partial failure handling.
 */
export class ReplaceService implements IReplaceService {
  constructor(
    private readonly vaultService: IVaultService,
    private readonly logger: ILogger,
    /** Called after each file was rewritten, so the link index follows (the file API's other write paths do the same). */
    private readonly onFileSaved?: (vaultId: string, filePath: string, content: string) => void,
  ) {}

  /**
   * Replaces all occurrences of query with replacement in the specified vault.
   * Uses atomic writes (temp → rename) per file.
   * Processes at most 100 files per operation.
   * On partial failure, successful replacements are kept and failed files are reported.
   *
   * Note: Write access must be verified by the caller (route handler) before invoking this method.
   */
  async replace(vaultId: string, options: IReplaceOptions): Promise<ReplaceResponse> {
    const startTime = Date.now()

    // Replace what the search found: the search's query syntax decides the text to substitute.
    const target = replaceTarget(options)
    if (options.regex) validateRegexPattern(target)

    const files: ReplaceFileResult[] = []
    const failed: ReplaceFailure[] = []
    let totalReplacements = 0

    // Determine which files to process
    const filePaths = await this.resolveFilePaths(vaultId, options)

    const filesToProcess = filePaths

    // Build the replacer
    const replacer = this.buildReplacer({ ...options, query: target })

    // Process files sequentially
    for (const [index, filePath] of filesToProcess.entries()) {
      // The cap counts rewritten files, not files looked at: 100 untouched notes ahead of a match must not hide it.
      if (files.length >= MAX_REPLACE_FILES) {
        failed.push({
          path: filePath,
          reason: `Grenze von ${MAX_REPLACE_FILES} geänderten Dateien erreicht — ${filesToProcess.length - index} weitere Dateien wurden nicht bearbeitet`,
        })
        break
      }

      // Check global timeout — stop processing further files rather than
      // letting delays (e.g. several large files) compound across the batch.
      if (Date.now() - startTime > GLOBAL_TIMEOUT_MS) {
        failed.push({ path: filePath, reason: 'Zeitlimit von 30 Sekunden erreicht — Datei wurde nicht bearbeitet' })
        continue
      }

      try {
        const result = await this.processFile(vaultId, filePath, replacer)
        if (result !== null) {
          files.push(result)
          totalReplacements += result.replacements
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        failed.push({ path: filePath, reason })
      }
    }

    this.logger.info('Replace completed', {
      vaultId,
      query: options.query,
      totalReplacements,
      fileCount: files.length,
      failedCount: failed.length,
    })

    return {
      totalReplacements,
      fileCount: files.length,
      files,
      failed,
    }
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  /**
   * Resolves the list of file paths to process.
   * If options.paths is provided, uses those (already capped at MAX_REPLACE_FILES by caller).
   * Otherwise, searches the vault tree for all text files.
   */
  private async resolveFilePaths(vaultId: string, options: IReplaceOptions): Promise<string[]> {
    if (options.paths && options.paths.length > 0) {
      return options.paths.slice(0, MAX_REPLACE_FILES)
    }

    // Get directory tree and extract all file paths
    const tree = await this.vaultService.getVaultTree(vaultId)
    const allFiles = this.extractFilePaths(tree)
    allFiles.sort((a, b) => a.localeCompare(b))
    return allFiles
  }

  /**
   * Builds a replacer function that applies the replacement to content.
   * Returns a function that takes the full file content and returns
   * { newContent, count } where count is the number of replacements made.
   */
  private buildReplacer(options: IReplaceOptions): (content: string) => { newContent: string; count: number } {
    if (options.regex) {
      const flags = options.caseSensitive ? 'g' : 'gi'
      return (content: string) => {
        // Count matches using exec loop
        const countRegex = compileUserRegex(options.query, flags)
        let count = 0
        let m: RegExpExecArray | null
        while ((m = countRegex.exec(content)) !== null) {
          count++
          if (m[0].length === 0) countRegex.lastIndex++
        }

        if (count === 0) {
          return { newContent: content, count: 0 }
        }

        // Perform the actual replacement using native String.replace
        // which correctly handles $1, $2, $&, $$, $`, $' patterns
        const replaceRegex = compileUserRegex(options.query, flags)
        const newContent = content.replace(replaceRegex, options.replacement)
        return { newContent, count }
      }
    }

    // Plain-text replacement
    return (content: string) => {
      const queryLength = options.query.length
      if (queryLength === 0) {
        return { newContent: content, count: 0 }
      }

      let count = 0
      let result = ''
      const searchContent = content
      const searchLower = options.caseSensitive ? content : content.toLowerCase()
      const queryLower = options.caseSensitive ? options.query : options.query.toLowerCase()
      let pos = 0

      while (pos < searchContent.length) {
        const idx = searchLower.indexOf(queryLower, pos)
        if (idx === -1) {
          result += searchContent.substring(pos)
          break
        }
        result += searchContent.substring(pos, idx) + options.replacement
        count++
        pos = idx + queryLength
      }

      return { newContent: result, count }
    }
  }

  /**
   * Processes a single file: reads content, applies replacements, saves if changed.
   * Returns null if no matches were found or file is binary.
   * Throws on read or write failure.
   */
  private async processFile(
    vaultId: string,
    filePath: string,
    replacer: (content: string) => { newContent: string; count: number },
  ): Promise<ReplaceFileResult | null> {
    // Read file content
    const fileContent = await this.vaultService.getFileContent(vaultId, filePath)

    // Skip binary files
    if (fileContent.isBinary) {
      return null
    }

    // A truncated read holds only the head of the file: saving it back would cut the rest off.
    if (fileContent.isTruncated) {
      throw new Error('Datei ist zu groß zum Ersetzen (nur der Anfang wurde gelesen) — nicht geändert')
    }

    // Reject files too large to safely run a regex/text replacement over
    if (fileContent.size > MAX_FILE_SIZE) {
      throw new Error(`Datei überschreitet die maximale Größe von ${MAX_FILE_SIZE / (1024 * 1024)} MB`)
    }

    // Apply replacement
    const { newContent, count } = replacer(fileContent.content)

    // No matches found — skip
    if (count === 0) {
      return null
    }

    // Write the replaced content atomically via vaultService
    // If-Match: a note edited since it was read (open editor, sync) is reported, never overwritten.
    await this.vaultService.saveFile(vaultId, filePath, newContent, fileContent.etag)
    this.notifySaved(vaultId, filePath, newContent)

    return {
      path: filePath,
      replacements: count,
    }
  }

  /** Keeps the link index in step; a failing hook never fails the replace (the file is already written). */
  private notifySaved(vaultId: string, filePath: string, content: string): void {
    if (!this.onFileSaved || !filePath.endsWith('.md')) return
    try {
      this.onFileSaved(vaultId, filePath, content)
    } catch (error) {
      this.logger.warn('Link index update after replace failed', {
        vaultId, filePath, error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  /**
   * Extracts all file paths (relative) from a directory tree recursively.
   * Only includes files (not directories). Skips internal files (with _ prefix).
   */
  private extractFilePaths(tree: import('../vault/index.js').DirectoryTree): string[] {
    const paths: string[] = []
    this.collectFiles(tree, paths)
    return paths
  }

  /**
   * Recursively collects file paths from a directory tree node.
   * Skips files with _ prefix (internal files).
   */
  private collectFiles(node: import('../vault/index.js').DirectoryTree, paths: string[]): void {
    if (node.type === 'file') {
      if (node.path) {
        const fileName = this.getFileName(node.path)
        if (!fileName.startsWith('_')) {
          paths.push(node.path)
        }
      }
      return
    }

    if (node.children) {
      for (const child of node.children) {
        this.collectFiles(child, paths)
      }
    }
  }

  /**
   * Gets the file name (last segment) from a relative path.
   */
  private getFileName(filePath: string): string {
    const parts = filePath.split('/')
    return parts[parts.length - 1] ?? filePath
  }
}

/**
 * The text (or regex) a replace substitutes, read the way the search reads the query:
 *  - regex toggle: the free text after the operators is the pattern (as in the search);
 *  - one word or quoted phrase: that text (`"Projekt Alpha"`);
 *  - only bare words (`Projekt Alpha`): the words as written, as one phrase — the plain case;
 *  - anything with OR, `/regex/`, an excluded word or several phrases is refused.
 *
 * @throws ReplaceValidationError when the query has no unambiguous text to replace
 */
function replaceTarget(options: IReplaceOptions): string {
  const parsed = parseSearchQuery(options.query)
  const freeText = parsed.operators.length > 0 ? parsed.freeText : options.query
  if (options.regex || freeText.trim() === '') return freeText

  const found = replaceTerms(parseQueryExpression(options.query))
  if (found !== null && found.terms.length === 1) return found.terms[0]!
  if (found !== null && found.terms.length > 1 && found.allWords) return freeText.trim()
  throw new ReplaceValidationError(
    'Ersetzen braucht einen einzelnen Suchbegriff oder eine Wortfolge — ohne OR, Ausschluss oder /Regex/, z. B. "Projekt Alpha".',
  )
}
