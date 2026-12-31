import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { DirectoryTree } from '../vault/index.js'
import type {
  ISearchService,
  ISearchOptions,
  SearchResponse,
  SearchFileResult,
  SearchHit,
  SkippedFile,
  MultiVaultSearchResponse,
  VaultSearchResult,
  FailedVault,
} from './types.js'
import { parseSearchQuery, isTextOperator } from './query-parser.js'
import type { ParsedOperator } from './query-parser.js'
import {
  parseQueryExpression,
  literalQuery,
  regexNode,
  needsContent,
  isEmptyQuery,
  collectFileNodes,
  type QueryNode,
} from './query-expression.js'
import { evaluateMeta, evaluateContent, type FileFacts, type LineHits, type MatchRange } from './query-evaluator.js'
import { globMatch } from './glob-match.js'
import { compileUserRegex } from './regex-safety.js'
import type { ILinkIndex } from '../link-index/types.js'
import { foldForSearch, foldQuery } from '@slatebase/shared-contracts'
import type { UserIgnoreResolver } from '../obsidian-config/user-ignore.js'

// ─── Constants ───────────────────────────────────────────────────────────────

/** Maximum number of files to search in a single operation. */
const MAX_FILES = 1000

/** Global timeout for search operations in milliseconds (30 seconds). */
const GLOBAL_TIMEOUT_MS = 30_000

/** Maximum file size to search (10 MB). */
const MAX_FILE_SIZE = 10 * 1024 * 1024

/** Maximum length of matched text returned per hit. */
const MAX_MATCH_TEXT_LENGTH = 200

type TruncationReason = 'file_limit' | 'time_limit' | 'result_limit'
type FileNode = Extract<QueryNode, { kind: 'file' }>

/** A file of the vault tree with the timestamps used for sorting. */
interface FileEntry {
  path: string
  mtime?: number | undefined
  ctime?: number | undefined
}

/** Result of searching one vault within shared budgets. */
interface VaultPassResult {
  results: SearchFileResult[]
  totalHits: number
  filesSearched: number
  truncationReason?: TruncationReason
}

/** A matched line before context is attached. */
interface RawHit {
  lineIndex: number
  matchText: string
  matchLine: string
  ranges: MatchRange[]
}

const TRUNCATION_MESSAGE: Record<TruncationReason, (maxResults: number) => string> = {
  file_limit: () => `Dateilimit von ${MAX_FILES} erreicht. Nicht alle Dateien wurden durchsucht.`,
  time_limit: () => 'Zeitlimit von 30 Sekunden erreicht. Nicht alle Dateien wurden durchsucht.',
  result_limit: (max) => `Ergebnislimit von ${max} erreicht. Es existieren weitere Treffer.`,
}

// ─── SearchService Implementation ───────────────────────────────────────────

/**
 * Full-text search over vault files with Obsidian's query syntax (see `query-expression.ts`).
 * File metadata (path, name, tags, properties) is checked first, so a file it rules out is never
 * read. Respects file limit (1000), time limit (30s) and result limit (maxResults).
 */
export class SearchService implements ISearchService {
  constructor(
    private readonly vaultService: IVaultService,
    private readonly _vaultAccessControl: IVaultAccessControl,
    private readonly logger: ILogger,
    private readonly linkIndexResolver?: (vaultId: string) => Promise<ILinkIndex | undefined>,
    /** The vault's "Excluded files" (app.json `userIgnoreFilters`); matching files are left out of every search. */
    private readonly userIgnoreResolver?: UserIgnoreResolver,
  ) {}

  /**
   * Searches all text files in a vault for the given query.
   * Respects file limit (1000), time limit (30s), and result limit (maxResults).
   */
  async search(vaultId: string, options: ISearchOptions): Promise<SearchResponse> {
    const startTime = Date.now()
    const query = this.compileQuery(options)
    const skippedFiles: SkippedFile[] = []

    const pass = isEmptyQuery(query)
      ? { results: [], totalHits: 0, filesSearched: 0 }
      : await this.searchVault(vaultId, query, options, startTime, MAX_FILES, options.maxResults, skippedFiles)

    const durationMs = Date.now() - startTime
    this.logger.info('Search completed', {
      vaultId,
      query: options.query,
      totalHits: pass.totalHits,
      filesSearched: pass.filesSearched,
      truncated: pass.truncationReason !== undefined,
      durationMs,
    })

    const response: SearchResponse = {
      results: pass.results,
      totalHits: pass.totalHits,
      filesSearched: pass.filesSearched,
      truncated: pass.truncationReason !== undefined,
      skippedFiles,
      durationMs,
      parsedQuery: query,
    }
    if (pass.truncationReason !== undefined) {
      response.truncationReason = pass.truncationReason
      response.truncationMessage = TRUNCATION_MESSAGE[pass.truncationReason](options.maxResults)
    }
    return response
  }

  /**
   * Searches across multiple vaults with the same query and shared limits.
   * Filters vaults by user read access, returns partial results on vault failure.
   *
   * @param userId - The authenticated user's ID for access control checks
   * @param vaultIds - Specific vault IDs to search (max 20). If empty, searches all accessible vaults.
   * @param options - Search options (query, caseSensitive, regex, contextLines, maxResults)
   */
  async searchMultiVault(userId: string, vaultIds: string[], options: ISearchOptions): Promise<MultiVaultSearchResponse> {
    const startTime = Date.now()
    // Compiling validates every regex before any vault is touched.
    const query = this.compileQuery(options)

    const allVaults = await this.vaultService.getVaultList(userId)
    let vaultsToSearch: Array<{ id: string; name: string }>
    if (vaultIds.length === 0) {
      vaultsToSearch = allVaults.map((v) => ({ id: v.id, name: v.name }))
    } else {
      vaultsToSearch = []
      for (const vId of vaultIds.slice(0, 20)) {
        try {
          await this._vaultAccessControl.checkReadAccess(vId, userId)
          const info = allVaults.find((v) => v.id === vId)
          if (info) vaultsToSearch.push({ id: info.id, name: info.name })
        } catch (error) {
          // A vault the user asked for but cannot read is left out of the search; the log says which one.
          this.logger.warn('Search skipped a requested vault (no access or unknown vault)', {
            vaultId: vId, userId, error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
    vaultsToSearch.sort((a, b) => a.name.localeCompare(b.name))

    const vaultResults: VaultSearchResult[] = []
    const failedVaults: FailedVault[] = []
    let totalHits = 0
    let filesSearched = 0
    let truncationReason: TruncationReason | undefined

    for (const vault of vaultsToSearch) {
      if (isEmptyQuery(query)) break
      if (Date.now() - startTime > GLOBAL_TIMEOUT_MS) { truncationReason = 'time_limit'; break }
      if (filesSearched >= MAX_FILES) { truncationReason = 'file_limit'; break }
      if (totalHits >= options.maxResults) { truncationReason = 'result_limit'; break }

      try {
        const pass = await this.searchVault(
          vault.id, query, options, startTime, MAX_FILES - filesSearched, options.maxResults - totalHits, null,
        )
        filesSearched += pass.filesSearched
        if (pass.results.length > 0) {
          vaultResults.push({ vaultId: vault.id, vaultName: vault.name, results: pass.results, totalHits: pass.totalHits })
          totalHits += pass.totalHits
        }
        if (pass.truncationReason !== undefined) {
          truncationReason = pass.truncationReason
          if (truncationReason !== 'file_limit') break
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        failedVaults.push({ vaultId: vault.id, vaultName: vault.name, reason })
        this.logger.warn('Multi-vault search: vault failed', { vaultId: vault.id, vaultName: vault.name, reason })
      }
    }

    const durationMs = Date.now() - startTime
    this.logger.info('Multi-vault search completed', {
      userId,
      query: options.query,
      vaultsSearched: vaultResults.length,
      vaultsFailed: failedVaults.length,
      totalHits,
      filesSearched,
      truncated: truncationReason !== undefined,
      durationMs,
    })

    const response: MultiVaultSearchResponse = {
      vaults: vaultResults,
      totalHits,
      filesSearched,
      truncated: truncationReason !== undefined,
      failedVaults,
      durationMs,
      parsedQuery: query,
    }
    if (truncationReason !== undefined) {
      response.truncationReason = truncationReason
      response.truncationMessage = TRUNCATION_MESSAGE[truncationReason](options.maxResults)
    }
    return response
  }

  // ─── Query compilation ─────────────────────────────────────────────────────

  /**
   * Turns the request into a query tree.
   *  - `literal`: the whole query is one substring (internal callers searching for a name);
   *  - `regex` toggle: operators are extracted as before and the remaining free text is ONE regex;
   *  - otherwise: Obsidian's search syntax (words, OR, parentheses, `/regex/`, operators).
   */
  private compileQuery(options: ISearchOptions): QueryNode {
    if (options.literal) return literalQuery(options.query)
    if (!options.regex) return parseQueryExpression(options.query)

    const parsed = parseSearchQuery(options.query)
    const nodes: QueryNode[] = parsed.operators.map(operatorToNode)
    if (parsed.freeText.length > 0) nodes.push(regexNode(parsed.freeText, options.caseSensitive))
    else if (parsed.operators.length === 0) nodes.push(regexNode(options.query, options.caseSensitive))
    return nodes.length === 1 ? nodes[0]! : { kind: 'and', children: nodes }
  }

  // ─── One vault ─────────────────────────────────────────────────────────────

  /**
   * Searches one vault within the remaining file and hit budgets.
   * @param skipped Collects skipped files (single-vault search); `null` drops them (multi-vault).
   */
  private async searchVault(
    vaultId: string,
    query: QueryNode,
    options: ISearchOptions,
    startTime: number,
    fileBudget: number,
    hitBudget: number,
    skipped: SkippedFile[] | null,
  ): Promise<VaultPassResult> {
    const tree = await this.vaultService.getVaultTree(vaultId)
    const isExcluded = options.includeExcluded === true ? () => false : ((await this.userIgnoreResolver?.(vaultId)) ?? (() => false))
    const files = collectFiles(tree).filter((f) => !isExcluded(f.path)).sort((a, b) => a.path.localeCompare(b.path))
    const factsFor = await this.buildFacts(vaultId, query)

    // Metadata pass: drop files the path/name/tag/property terms already rule out, unread.
    const candidates = files.filter((f) => evaluateMeta(query, factsFor(f)) !== false)
    let truncationReason: TruncationReason | undefined
    const toSearch = candidates.length > fileBudget ? candidates.slice(0, fileBudget) : candidates
    if (candidates.length > fileBudget) truncationReason = 'file_limit'

    // No text terms: metadata alone decided — list the files without opening them.
    if (!needsContent(query)) {
      return {
        results: toSearch.map((f) => this.fileResult(f, [], 0)),
        totalHits: 0,
        filesSearched: toSearch.length,
        ...(truncationReason !== undefined ? { truncationReason } : {}),
      }
    }

    const results: SearchFileResult[] = []
    let totalHits = 0
    let filesSearched = 0

    for (const file of toSearch) {
      if (Date.now() - startTime > GLOBAL_TIMEOUT_MS) { truncationReason = 'time_limit'; break }
      if (totalHits >= hitBudget) { truncationReason = 'result_limit'; break }

      let content: string
      try {
        const fc = await this.vaultService.getFileContent(vaultId, file.path)
        if (fc.size > MAX_FILE_SIZE) { skipped?.push({ path: file.path, reason: 'too_large' }); continue }
        if (fc.isBinary) { skipped?.push({ path: file.path, reason: 'binary' }); continue }
        content = fc.content
      } catch {
        skipped?.push({ path: file.path, reason: 'unreadable' })
        continue
      }
      filesSearched++

      const lines = content.split('\n')
      const result = evaluateContent(query, factsFor(file), lines, options.caseSensitive)
      if (!result.ok) continue

      const { rawHits, matches } = takeHits(result.hits, lines, hitBudget - totalHits)
      const hits = this.buildHitsWithContext(rawHits, lines, options.contextLines)
      results.push(this.fileResult(file, hits, matches))
      totalHits += matches
      if (totalHits >= hitBudget && matches > 0) truncationReason = 'result_limit'
    }

    return { results, totalHits, filesSearched, ...(truncationReason !== undefined ? { truncationReason } : {}) }
  }

  /**
   * Resolves the tag/property terms of the query against the vault's link index once,
   * and returns the per-file facts the evaluator asks.
   */
  private async buildFacts(vaultId: string, query: QueryNode): Promise<(file: FileEntry) => FileFacts> {
    const fileNodes = collectFileNodes(query)
    const needsIndex = fileNodes.some((n) => n.op === 'tag' || n.op === 'property')
    const linkIndex = needsIndex ? await this.linkIndexResolver?.(vaultId) : undefined
    const sets = new Map<FileNode, Set<string> | null>()
    // `path:/re/` and `file:/re/` were validated by the parser; compile each once per search.
    const regexes = new Map<FileNode, RegExp>()
    for (const node of fileNodes) {
      if (node.op === 'tag' || node.op === 'property') sets.set(node, linkIndex ? resolveIndexSet(node, linkIndex) : null)
      if (node.regex) regexes.set(node, compileUserRegex(node.regex.source, 'i'))
    }

    return (file) => {
      const name = getFileName(file.path)
      return {
        path: file.path,
        name,
        matchesFileNode: (node) => {
          switch (node.op) {
            case 'path':
              return matchPath(node, file.path, regexes.get(node))
            case 'file': {
              const re = regexes.get(node)
              return re ? re.test(name) : foldForSearch(name).text.includes(foldQuery(node.value))
            }
            default: {
              // Without a link index (tests, index not built yet) tag/property cannot narrow anything.
              const set = sets.get(node)
              return set === null || set === undefined ? true : set.has(file.path)
            }
          }
        },
      }
    }
  }

  private fileResult(file: FileEntry, hits: SearchHit[], hitCount: number): SearchFileResult {
    return {
      filePath: file.path,
      fileName: getFileName(file.path),
      hits,
      hitCount,
      ...(file.mtime !== undefined ? { mtime: file.mtime } : {}),
      ...(file.ctime !== undefined ? { ctime: file.ctime } : {}),
    }
  }

  // ─── Context lines ─────────────────────────────────────────────────────────

  /**
   * Builds SearchHit objects with context lines.
   * Merges context blocks for nearby hits to avoid duplicate lines.
   */
  private buildHitsWithContext(rawHits: RawHit[], lines: string[], contextLines: number): SearchHit[] {
    const totalLines = lines.length
    const result: SearchHit[] = []

    for (const block of groupNearbyHits(rawHits, contextLines)) {
      const blockStartLine = Math.max(0, block[0]!.lineIndex - contextLines)
      const blockEndLine = Math.min(totalLines - 1, block[block.length - 1]!.lineIndex + contextLines)

      for (let hitIdx = 0; hitIdx < block.length; hitIdx++) {
        const hit = block[hitIdx]!
        const hitLine = hit.lineIndex

        // Context before: from the edge of the previous hit's context (or block start)
        const contextBeforeStart = hitIdx === 0
          ? blockStartLine
          : Math.max(block[hitIdx - 1]!.lineIndex + 1, hitLine - contextLines)
        // Context after: up to the next hit's context start (or block end)
        const contextAfterEnd = hitIdx === block.length - 1
          ? blockEndLine
          : Math.min(block[hitIdx + 1]!.lineIndex - 1, hitLine + contextLines)

        result.push({
          line: hitLine + 1, // 1-based
          matchText: hit.matchText,
          contextBefore: lines.slice(contextBeforeStart, hitLine),
          contextAfter: lines.slice(hitLine + 1, contextAfterEnd + 1),
          matchLine: hit.matchLine,
          ranges: hit.ranges,
        })
      }
    }
    return result
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────

/** Converts an operator of the legacy parser (regex mode) into a tree node. */
function operatorToNode(op: ParsedOperator): QueryNode {
  let node: QueryNode
  if (isTextOperator(op.type)) {
    const terms: QueryNode[] = (op.terms ?? []).map((t) => ({ kind: 'text', value: t, phrase: true }))
    node = { kind: 'scope', op: op.type, child: terms.length === 1 ? terms[0]! : { kind: 'and', children: terms } }
  } else {
    node = {
      kind: 'file',
      op: op.type as FileNode['op'],
      value: op.type === 'tag' ? op.value.replace(/^#/, '') : op.value,
      ...(op.propertyKey !== undefined ? { propertyKey: op.propertyKey } : {}),
      ...(op.propertyValue !== undefined ? { propertyValue: op.propertyValue } : {}),
    }
  }
  return op.negated ? { kind: 'not', child: node } : node
}

/**
 * Keeps hit lines in line order until the match budget is spent.
 * @returns the lines kept and the number of matches they hold
 */
function takeHits(hits: LineHits, lines: string[], budget: number): { rawHits: RawHit[]; matches: number } {
  const rawHits: RawHit[] = []
  let matches = 0
  for (const lineIndex of [...hits.keys()].sort((a, b) => a - b)) {
    if (matches >= budget) break
    const line = lines[lineIndex] ?? ''
    const ranges = [...hits.get(lineIndex)!].sort((a, b) => a.start - b.start)
    const first = ranges[0]!
    const text = line.slice(first.start, first.end)
    rawHits.push({
      lineIndex,
      matchText: text.length > MAX_MATCH_TEXT_LENGTH ? text.slice(0, MAX_MATCH_TEXT_LENGTH) : text,
      matchLine: line,
      ranges,
    })
    matches += ranges.length
  }
  return { rawHits, matches }
}

/** Groups hits whose context would overlap (distance < 2*contextLines+1). */
function groupNearbyHits(rawHits: RawHit[], contextLines: number): RawHit[][] {
  if (rawHits.length === 0) return []
  const mergeDistance = 2 * contextLines + 1
  const blocks: RawHit[][] = []
  let current = [rawHits[0]!]
  for (let i = 1; i < rawHits.length; i++) {
    const hit = rawHits[i]!
    if (hit.lineIndex - current[current.length - 1]!.lineIndex < mergeDistance) current.push(hit)
    else { blocks.push(current); current = [hit] }
  }
  blocks.push(current)
  return blocks
}

/** All files of a directory tree, with their timestamps. */
function collectFiles(node: DirectoryTree, out: FileEntry[] = []): FileEntry[] {
  if (node.type === 'file') {
    if (node.path) out.push({ path: node.path, mtime: node.mtime, ctime: node.ctime })
    return out
  }
  for (const child of node.children ?? []) collectFiles(child, out)
  return out
}

/** `path:` — a regex, a glob (`*`, `?`), or else a case- and accent-insensitive substring (as in Obsidian). */
function matchPath(node: FileNode, path: string, regex: RegExp | undefined): boolean {
  if (regex) return regex.test(path)
  if (/[*?]/.test(node.value)) return globMatch(path, node.value)
  return foldForSearch(path).text.includes(foldQuery(node.value))
}

/** Files of a tag (nested tags included: `tag:#a` finds `#a/b`) or a property, from the link index. */
function resolveIndexSet(node: FileNode, linkIndex: ILinkIndex): Set<string> {
  if (node.op === 'property') {
    return new Set(linkIndex.getFilesByProperty(node.propertyKey ?? node.value, node.propertyValue))
  }
  const tagId = `tag:${node.value.toLowerCase()}`
  const result = new Set<string>()
  for (const edge of linkIndex.getGraph({ includeTags: true }).edges) {
    if (edge.type !== 'tag') continue
    // Tags are case-insensitive; the graph carries one canonical spelling.
    const target = edge.target.toLowerCase()
    if (target === tagId || target.startsWith(`${tagId}/`)) result.add(edge.source)
  }
  return result
}

/** The file name (last segment) of a relative path. */
function getFileName(filePath: string): string {
  const parts = filePath.split('/')
  return parts[parts.length - 1] ?? filePath
}
