/**
 * Pure logic of the file explorer's search filter (Obsidian 1.16 "Show search filter").
 *
 * The filter looks at file and folder names only, case- and accent-insensitively (same fold as the
 * vault search). A file stays when its name contains the query. A folder stays when its own name
 * matches (then with everything inside, so the user can browse it) or when something below it
 * matches (then only the matching branches), and such an ancestor is reported so the explorer can
 * show it open.
 *
 * @module file-explorer/explorer-name-filter
 */
import type { DirectoryTree } from '../../types'
import { foldForSearch, foldQuery } from '../../utils/searchFold'

/** Result of filtering the children of one vault (or folder). */
export interface ExplorerNameFilterResult {
  /** The entries that stay, in their original order. */
  children: DirectoryTree[]
  /** Paths of the folders that stay because something below them matches; they are shown expanded. */
  expandedFolders: string[]
}

/** Whether the filter text counts as a filter at all (blank means "show everything"). */
export function isExplorerFilterActive(query: string): boolean {
  return foldQuery(query.trim()).length > 0
}

/** Whether a single file or folder name contains the (already folded) query. */
function nameMatches(name: string, foldedQuery: string): boolean {
  return foldForSearch(name).text.includes(foldedQuery)
}

/** Filters one entry; returns null when neither it nor anything below it matches. */
function filterNode(node: DirectoryTree, foldedQuery: string, expanded: string[]): DirectoryTree | null {
  const selfMatches = nameMatches(node.name, foldedQuery)
  if (node.type !== 'directory') return selfMatches ? node : null
  // A folder whose own name matches keeps its whole content.
  if (selfMatches) return node

  const kept: DirectoryTree[] = []
  for (const child of node.children ?? []) {
    const result = filterNode(child, foldedQuery, expanded)
    if (result) kept.push(result)
  }
  if (kept.length === 0) return null
  expanded.push(node.path)
  return { ...node, children: kept }
}

/**
 * Filters the entries of a vault by name.
 *
 * @param children - Top-level entries of the vault (or of any folder).
 * @param query - The text typed into the filter; blank leaves everything in place.
 * @returns The remaining entries and the ancestor folders to show open. The input is not mutated.
 */
export function filterExplorerChildren(children: DirectoryTree[], query: string): ExplorerNameFilterResult {
  const foldedQuery = foldQuery(query.trim())
  if (foldedQuery.length === 0) return { children, expandedFolders: [] }

  const expandedFolders: string[] = []
  const kept: DirectoryTree[] = []
  for (const child of children) {
    const result = filterNode(child, foldedQuery, expandedFolders)
    if (result) kept.push(result)
  }
  return { children: kept, expandedFolders }
}
