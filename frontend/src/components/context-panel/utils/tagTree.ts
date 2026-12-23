/**
 * Groups the vault's flat tag list into the hierarchy its names describe.
 *
 * A nested tag is one name with slashes in it — `Rezepte/Hauptspeise` is a
 * single tag, not a tag inside a folder. This turns the flat list into the tree
 * the names imply so the panel can collapse a family of tags into one row.
 */

import type { TagEntry } from '../../../state/documentPanelData'

/** How the tag list is ordered. */
export type TagSortOrder = 'name-asc' | 'name-desc' | 'count-desc' | 'count-asc'

export interface TagTreeNode {
  /** Last path segment — what the row shows (`Hauptspeise`). */
  segment: string
  /** Full tag name, what a click filters on (`Rezepte/Hauptspeise`). */
  name: string
  /**
   * Notes carrying exactly this tag. `0` marks a node that exists only because
   * something below it does: `#Rezepte/Hauptspeise` alone implies a `Rezepte`
   * row that no note is tagged with.
   */
  count: number
  /** Distinct notes in this node's whole subtree, itself included. */
  totalCount: number
  children: TagTreeNode[]
}

/**
 * Builds the tag tree, ordered at every level (alphabetical by default).
 * Segments that differ only in case (`Rezepte` / `rezepte`) are one node, as
 * tags are case-insensitive; the first spelling met names it.
 *
 * `totalCount` counts distinct notes rather than summing the children's counts:
 * a note tagged both `#Rezepte` and `#Rezepte/Hauptspeise` is one note, and
 * showing it twice in the parent row would not match the file list a click
 * opens. Entries without a `files` list fall back to the sum.
 *
 * @param entries - Flat tag list as the vault reports it
 * @param order - Sort order applied at every level
 * @returns Root-level nodes
 */
export function buildTagTree(entries: TagEntry[], order: TagSortOrder = 'name-asc'): TagTreeNode[] {
  interface Builder {
    segment: string
    name: string
    count: number
    files: Set<string>
    /** Cleared once any entry in the subtree arrives without a file list. */
    filesKnown: boolean
    ownSum: number
    children: Map<string, Builder>
  }

  const roots = new Map<string, Builder>()

  function child(into: Map<string, Builder>, segment: string, name: string): Builder {
    const key = segment.toLowerCase()
    let node = into.get(key)
    if (!node) {
      node = { segment, name, count: 0, files: new Set(), filesKnown: true, ownSum: 0, children: new Map() }
      into.set(key, node)
    }
    return node
  }

  for (const entry of entries) {
    // A leading/trailing or doubled slash would otherwise create empty rows.
    const segments = entry.name.split('/').filter((segment) => segment !== '')
    if (segments.length === 0) continue

    let level = roots
    let path = ''
    let node: Builder | null = null

    for (const segment of segments) {
      path = path === '' ? segment : `${path}/${segment}`
      node = child(level, segment, path)
      node.ownSum += entry.count
      if (entry.files) {
        for (const file of entry.files) node.files.add(file)
      } else {
        node.filesKnown = false
      }
      level = node.children
    }

    // Only the deepest node is the tag itself; the ones above are containers.
    if (node) node.count = entry.count
  }

  function finish(builders: Map<string, Builder>): TagTreeNode[] {
    return Array.from(builders.values())
      .map((builder) => ({
        segment: builder.segment,
        name: builder.name,
        count: builder.count,
        totalCount: builder.filesKnown ? builder.files.size : builder.ownSum,
        children: finish(builder.children),
      }))
      .sort(compareTagNodes(order))
  }

  return finish(roots)
}

/** Comparator for tag nodes; equal counts fall back to A to Z. */
function compareTagNodes(order: TagSortOrder): (a: TagTreeNode, b: TagTreeNode) => number {
  const byName = (a: TagTreeNode, b: TagTreeNode): number =>
    a.segment.toLowerCase().localeCompare(b.segment.toLowerCase())
  switch (order) {
    case 'name-desc':
      return (a, b) => byName(b, a)
    case 'count-desc':
      return (a, b) => b.totalCount - a.totalCount || byName(a, b)
    case 'count-asc':
      return (a, b) => a.totalCount - b.totalCount || byName(a, b)
    default:
      return byName
  }
}

/**
 * Keeps the nodes whose full name contains `query`, plus the ancestors that
 * lead to them. A node that matches itself keeps its whole subtree, so
 * filtering for `rezepte` still shows what is below `#Rezepte`.
 *
 * @param nodes - Tree from {@link buildTagTree}
 * @param query - Filter text; a leading `#` is ignored, case does not matter
 */
export function filterTagTree(nodes: TagTreeNode[], query: string): TagTreeNode[] {
  const needle = query.trim().replace(/^#/, '').toLowerCase()
  if (needle === '') return nodes

  function walk(list: TagTreeNode[]): TagTreeNode[] {
    const kept: TagTreeNode[] = []
    for (const node of list) {
      if (node.name.toLowerCase().includes(needle)) {
        kept.push(node)
        continue
      }
      const children = walk(node.children)
      if (children.length > 0) kept.push({ ...node, children })
    }
    return kept
  }

  return walk(nodes)
}

/**
 * Flat list of every tag that carries notes of its own, filtered and ordered.
 * Branch-only nodes (`Rezepte` when only `#Rezepte/Suppe` exists) are no tag.
 *
 * @param nodes - Tree from {@link buildTagTree}
 * @param query - Filter text, as for {@link filterTagTree}
 * @param order - Sort order
 */
export function flattenTagTree(nodes: TagTreeNode[], query: string, order: TagSortOrder): TagTreeNode[] {
  const needle = query.trim().replace(/^#/, '').toLowerCase()
  const result: TagTreeNode[] = []
  function walk(list: TagTreeNode[]): void {
    for (const node of list) {
      if (node.count > 0 && node.name.toLowerCase().includes(needle)) {
        result.push({ ...node, children: [] })
      }
      walk(node.children)
    }
  }
  walk(nodes)
  const byName = (a: TagTreeNode, b: TagTreeNode): number => a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  const compare: Record<TagSortOrder, (a: TagTreeNode, b: TagTreeNode) => number> = {
    'name-asc': byName,
    'name-desc': (a, b) => byName(b, a),
    'count-desc': (a, b) => b.count - a.count || byName(a, b),
    'count-asc': (a, b) => a.count - b.count || byName(a, b),
  }
  return result.sort(compare[order])
}

/** A tag name as the index sees it: a letter first, then letters, digits, `_`, `-`, `/`. */
const TAG_NAME_PATTERN = /^[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF][a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF_\-/]*$/

/**
 * Normalises what the user typed as a tag name (drops a leading `#` and spaces)
 * and checks it. Mirrors the server's check, so a bad name is refused before the request.
 *
 * @param input - Typed text
 * @returns The tag name without `#`, or `null` when it is not a valid tag
 */
export function parseTagName(input: string): string | null {
  const name = input.trim().replace(/^#/, '')
  return TAG_NAME_PATTERN.test(name) && !name.includes('//') && !name.endsWith('/') ? name : null
}

/**
 * The new name of `tag` when it is moved under `parent` (`''` = top level):
 * its last segment is kept (`a/b/c` moved under `x` becomes `x/c`).
 */
export function tagNameUnder(tag: string, parent: string): string {
  const segment = tag.split('/').pop() ?? tag
  return parent === '' ? segment : `${parent}/${segment}`
}

/**
 * Whether `dragged` may be dropped onto `target` to nest it there: not onto
 * itself, not into its own subtree, and not where it already sits.
 */
export function canNestTag(dragged: string, target: string): boolean {
  const from = dragged.toLowerCase()
  const into = target.toLowerCase()
  if (into === from || into.startsWith(`${from}/`)) return false
  return tagNameUnder(dragged, target).toLowerCase() !== from
}
