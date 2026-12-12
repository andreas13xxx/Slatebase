/**
 * Search state management for the search and discovery system.
 * Manages search queries, options, results, replace operations, and UI state.
 */

import { foldForSearch } from '../utils/searchFold'

// ─── Data Models (mirror backend response types for the frontend) ────────────

/** A single search hit within a file (one per matching line). */
export interface SearchHit {
  line: number
  matchText: string
  contextBefore: string[]
  contextAfter: string[]
  matchLine: string
  /** Every match in `matchLine` as `[start, end)` offsets (absent from older servers). */
  ranges?: Array<{ start: number; end: number }>
}

/** Search results grouped by file. */
export interface SearchFileResult {
  filePath: string
  fileName: string
  hits: SearchHit[]
  hitCount: number
  /** Last-modified / creation time, unix ms (for sorting). */
  mtime?: number
  ctime?: number
}

/** Text-scoping operators of the query syntax. */
export type SearchScopeOperator =
  | 'line' | 'section' | 'block' | 'content' | 'task' | 'task-todo' | 'task-done' | 'match-case' | 'ignore-case'

/**
 * The query as the server parsed it — mirrors `QueryNode` in `backend/src/search/query-expression.ts`.
 * Drives "explain search terms".
 */
export type SearchQueryNode =
  | { kind: 'and'; children: SearchQueryNode[] }
  | { kind: 'or'; children: SearchQueryNode[] }
  | { kind: 'not'; child: SearchQueryNode }
  | { kind: 'text'; value: string; phrase: boolean }
  | { kind: 'regex'; source: string; flags: string }
  | { kind: 'file'; op: 'path' | 'file' | 'tag' | 'property'; value: string; propertyKey?: string; propertyValue?: string; regex?: { source: string; flags: string } }
  | { kind: 'field'; op: 'path' | 'file'; child: SearchQueryNode }
  | { kind: 'scope'; op: SearchScopeOperator; child: SearchQueryNode }

/** Result order, as in Obsidian's search sort menu. */
export type SearchSortOrder = 'relevance' | 'name-asc' | 'name-desc' | 'mtime-desc' | 'mtime-asc' | 'ctime-desc' | 'ctime-asc'

/** Display toggles of the results area. */
export type SearchViewOption = 'collapsed' | 'showContext' | 'explain'

/** Response from the replace endpoint. */
export interface ReplaceResponse {
  totalReplacements: number
  fileCount: number
  files: ReplaceFileResult[]
  failed: ReplaceFailure[]
}

/** A single file that was successfully replaced. */
export interface ReplaceFileResult {
  path: string
  replacements: number
}

/** A file that failed during replacement. */
export interface ReplaceFailure {
  path: string
  reason: string
}

/** Multi-vault search result per vault. */
export interface VaultSearchResult {
  vaultId: string
  vaultName: string
  results: SearchFileResult[]
  totalHits: number
}

// ─── State ───────────────────────────────────────────────────────────────────

/** Global search state. */
export interface SearchState {
  query: string
  replacement: string
  caseSensitive: boolean
  regex: boolean
  scope: 'single' | 'all'
  results: SearchFileResult[] | null
  vaultResults: Record<string, SearchFileResult[]> | null
  totalHits: number
  truncated: boolean
  truncationMessage: string | null
  loading: boolean
  error: string | null
  replaceLoading: boolean
  replaceError: string | null
  lastReplaceResult: ReplaceResponse | null
  activeResultId: string | null
  /** The parsed query of the last search (null before the first, or from an older server). */
  parsedQuery: SearchQueryNode | null
  sortOrder: SearchSortOrder
  /** All file groups collapsed (file names only). */
  collapsed: boolean
  /** Show the context lines around each hit. */
  showContext: boolean
  /** Show the explanation of the search terms. */
  explain: boolean
}

/** Initial search state with no query or results. */
export const initialSearchState: SearchState = {
  query: '',
  replacement: '',
  caseSensitive: false,
  regex: false,
  scope: 'single',
  results: null,
  vaultResults: null,
  totalHits: 0,
  truncated: false,
  truncationMessage: null,
  loading: false,
  error: null,
  replaceLoading: false,
  replaceError: null,
  lastReplaceResult: null,
  activeResultId: null,
  parsedQuery: null,
  sortOrder: 'relevance',
  collapsed: false,
  showContext: false,
  explain: false,
}

// ─── Actions ─────────────────────────────────────────────────────────────────

/** Discriminated union of all search actions. */
export type SearchAction =
  | { type: 'SET_QUERY'; payload: string }
  | { type: 'SET_REPLACEMENT'; payload: string }
  | { type: 'SET_OPTION'; payload: { key: 'caseSensitive' | 'regex' | 'scope'; value: boolean | 'single' | 'all' } }
  | { type: 'SEARCH_STARTED' }
  | {
      type: 'SEARCH_SUCCESS'
      payload: {
        results: SearchFileResult[]
        /** Per-vault results of a multi-vault search (null for a single vault). */
        vaultResults?: Record<string, SearchFileResult[]> | null
        totalHits: number
        truncated: boolean
        truncationMessage: string | null
        parsedQuery?: SearchQueryNode | null
      }
    }
  | { type: 'SET_SORT_ORDER'; payload: SearchSortOrder }
  | { type: 'TOGGLE_VIEW_OPTION'; payload: SearchViewOption }
  | { type: 'SEARCH_ERROR'; payload: string }
  | { type: 'REPLACE_STARTED' }
  | { type: 'REPLACE_SUCCESS'; payload: ReplaceResponse }
  | { type: 'REPLACE_ERROR'; payload: string }
  | { type: 'CLEAR_RESULTS' }
  | { type: 'SET_ACTIVE_RESULT'; payload: string | null }

// ─── Reducer ─────────────────────────────────────────────────────────────────

/**
 * Pure reducer handling all search state transitions.
 */
export function searchReducer(state: SearchState, action: SearchAction): SearchState {
  switch (action.type) {
    case 'SET_QUERY':
      return {
        ...state,
        query: action.payload,
      }

    case 'SET_REPLACEMENT':
      return {
        ...state,
        replacement: action.payload,
      }

    case 'SET_OPTION': {
      const { key, value } = action.payload
      if (key === 'scope') {
        return { ...state, scope: value as 'single' | 'all' }
      }
      return { ...state, [key]: value as boolean }
    }

    case 'SEARCH_STARTED':
      return {
        ...state,
        loading: true,
        error: null,
      }

    case 'SEARCH_SUCCESS':
      return {
        ...state,
        results: action.payload.results,
        vaultResults: action.payload.vaultResults ?? null,
        parsedQuery: action.payload.parsedQuery ?? null,
        totalHits: action.payload.totalHits,
        truncated: action.payload.truncated,
        truncationMessage: action.payload.truncationMessage,
        loading: false,
        error: null,
      }

    case 'SEARCH_ERROR':
      return {
        ...state,
        loading: false,
        error: action.payload,
      }

    case 'REPLACE_STARTED':
      return {
        ...state,
        replaceLoading: true,
        replaceError: null,
      }

    case 'REPLACE_SUCCESS':
      return {
        ...state,
        replaceLoading: false,
        replaceError: null,
        lastReplaceResult: action.payload,
      }

    case 'REPLACE_ERROR':
      return {
        ...state,
        replaceLoading: false,
        replaceError: action.payload,
      }

    case 'CLEAR_RESULTS':
      return {
        ...state,
        results: null,
        vaultResults: null,
        totalHits: 0,
        truncated: false,
        truncationMessage: null,
        error: null,
        activeResultId: null,
        parsedQuery: null,
      }

    case 'SET_SORT_ORDER':
      return { ...state, sortOrder: action.payload }

    case 'TOGGLE_VIEW_OPTION':
      return { ...state, [action.payload]: !state[action.payload] }

    case 'SET_ACTIVE_RESULT':
      return {
        ...state,
        activeResultId: action.payload,
      }
  }
}

// ─── Sorting ─────────────────────────────────────────────────────────────────

/** The positive search words of a parsed query (not under a `not`, no regex), folded for matching. */
export function relevanceTerms(node: SearchQueryNode | null | undefined): string[] {
  if (!node) return []
  switch (node.kind) {
    case 'text': return node.value.trim() ? [foldForSearch(node.value.trim()).text] : []
    case 'and':
    case 'or': return node.children.flatMap(relevanceTerms)
    case 'field':
    case 'scope': return relevanceTerms(node.child)
    default: return []
  }
}

/**
 * How well a file matches the query words: a name match counts most (exact > prefix > contains),
 * then each different word found, headings, and the number of hits (with diminishing returns).
 * shortcut: scores only the hits the server returned (capped by maxResults), not the whole file; upgrade with a server-side ranking.
 */
export function relevanceScore(file: SearchFileResult, terms: string[]): number {
  if (terms.length === 0) return file.hitCount
  const stem = foldForSearch(file.fileName.replace(/\.[^.]+$/, '')).text
  const folder = foldForSearch(file.filePath).text
  const lines = file.hits.map((h) => foldForSearch(h.matchLine).text)
  let score = Math.log2(1 + file.hitCount) * 5
  for (const term of terms) {
    if (stem === term) score += 100
    else if (stem.startsWith(term)) score += 60
    else if (stem.includes(term)) score += 40
    else if (folder.includes(term)) score += 5
    const inText = lines.some((l) => l.includes(term))
    if (inText) score += 15
    if (inText && file.hits.some((h, i) => /^\s{0,3}#{1,6}\s/.test(h.matchLine) && lines[i]!.includes(term))) score += 10
  }
  return score
}

/**
 * Sorts file results by the chosen order; a missing timestamp sorts last, ties fall back to the path.
 * `relevance` puts the best match for the query first (`parsedQuery` supplies the words).
 */
export function sortSearchResults(
  results: SearchFileResult[],
  order: SearchSortOrder,
  parsedQuery?: SearchQueryNode | null,
): SearchFileResult[] {
  const byName = (a: SearchFileResult, b: SearchFileResult) =>
    a.fileName.localeCompare(b.fileName, undefined, { numeric: true, sensitivity: 'base' }) || a.filePath.localeCompare(b.filePath)
  if (order === 'relevance') {
    const terms = relevanceTerms(parsedQuery)
    const scored = new Map(results.map((f) => [f, relevanceScore(f, terms)]))
    return [...results].sort((a, b) => scored.get(b)! - scored.get(a)! || byName(a, b))
  }
  const byTime = (key: 'mtime' | 'ctime', dir: 1 | -1) => (a: SearchFileResult, b: SearchFileResult) => {
    const av = a[key]
    const bv = b[key]
    if (av === undefined && bv === undefined) return byName(a, b)
    if (av === undefined) return 1
    if (bv === undefined) return -1
    return (av - bv) * dir || byName(a, b)
  }
  const compare = {
    relevance: byName,
    'name-asc': byName,
    'name-desc': (a: SearchFileResult, b: SearchFileResult) => byName(b, a),
    'mtime-desc': byTime('mtime', -1),
    'mtime-asc': byTime('mtime', 1),
    'ctime-desc': byTime('ctime', -1),
    'ctime-asc': byTime('ctime', 1),
  }[order]
  return [...results].sort(compare)
}

/** A Markdown list of links to the result files: `[[path]]` for notes (no `.md`), `[[path.ext]]` for other files. */
export function resultsAsMarkdown(files: SearchFileResult[]): string {
  return files.map((f) => `- [[${f.filePath.replace(/\.md$/i, '')}]]`).join('\n')
}
