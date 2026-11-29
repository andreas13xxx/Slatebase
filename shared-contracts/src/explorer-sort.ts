// Sort order of the file explorer. Obsidian stores it as `sortOrder` in the layout of the
// `file-explorer` leaf in `.obsidian/workspace.json`; the names below are the values it writes.
// Only the first (`alphabetical`) is confirmed from a real vault file, the others are Obsidian's
// documented names.

import type { DirectoryTree } from './vault.js'

export const EXPLORER_SORT_ORDERS = [
  'alphabetical',
  'alphabeticalReverse',
  'byModifiedTime',
  'byModifiedTimeReverse',
  'byCreatedTime',
  'byCreatedTimeReverse',
] as const

export type ExplorerSortOrder = (typeof EXPLORER_SORT_ORDERS)[number]

/** What the explorer shows when the layout names no order (or one Slatebase does not know). */
export const DEFAULT_EXPLORER_SORT_ORDER: ExplorerSortOrder = 'alphabetical'

/** Narrows a value read from the layout; anything else (a plugin's own order, a wrong type) is not one of ours. */
export function isExplorerSortOrder(value: unknown): value is ExplorerSortOrder {
  return typeof value === 'string' && (EXPLORER_SORT_ORDERS as readonly string[]).includes(value)
}

function byName(a: DirectoryTree, b: DirectoryTree): number {
  return a.name.toLowerCase().localeCompare(b.name.toLowerCase())
}

/**
 * Orders the entries of one folder. Folders stay on top and keep their name order (alphabetical, or
 * reversed for the reverse orders): only files have times. Files with a missing time sort as the
 * oldest, ties fall back to the name so the result is stable. Returns a new array.
 */
export function sortExplorerEntries(entries: readonly DirectoryTree[], order: ExplorerSortOrder): DirectoryTree[] {
  const reverse = order.endsWith('Reverse')
  const directories = entries.filter((entry) => entry.type === 'directory').sort(byName)
  const files = entries.filter((entry) => entry.type !== 'directory')

  if (order === 'alphabetical' || order === 'alphabeticalReverse') {
    files.sort(byName)
    if (reverse) {
      directories.reverse()
      files.reverse()
    }
  } else {
    const time = (entry: DirectoryTree): number => (order.startsWith('byModified') ? entry.mtime : entry.ctime) ?? 0
    // Newest first is the plain order; "Reverse" puts the oldest first.
    files.sort((a, b) => (reverse ? time(a) - time(b) : time(b) - time(a)) || byName(a, b))
  }
  return [...directories, ...files]
}
