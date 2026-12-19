/**
 * The graph.json filter and colour-group options, applied to Slatebase's graph the way Obsidian's
 * graph applies them: `search` (a search query; only notes it finds stay), `hideUnresolved`,
 * `showAttachments`, `showOrphans`, and `colorGroups` (`{ query, color: { a, rgb } }`, the first
 * group whose query finds a note colours it).
 *
 * Queries run through Slatebase's own search (`GET /vaults/:id/search`), the same engine and
 * syntax as the search panel, so `path:`, `tag:`, `file:` etc. work as in Obsidian.
 *
 * @module graph-file-filter
 */
import type { GraphData, GraphNode } from '../types'

/** The graph.json values that change which nodes are shown. */
export interface GraphFileFilterOptions {
  hideUnresolved: boolean
  showAttachments: boolean
  showOrphans: boolean
  /** Paths the `search` option found; `null` = no search set. */
  searchMatches: ReadonlySet<string> | null
}

/** One parsed colour group. */
export interface GraphColorGroupSpec {
  query: string
  /** CSS colour (`rgba(...)`). */
  color: string
}

/** The search API the filter needs. */
export interface IGraphSearchApiClient {
  searchVault(vaultId: string, params: Record<string, string>): Promise<unknown>
}

/** Most hits one query may return (the search route's own maximum). */
const MAX_SEARCH_RESULTS = 500

function isNote(node: GraphNode): boolean {
  return (node.path ?? node.id).toLowerCase().endsWith('.md')
}

/**
 * Returns the graph without the nodes the options hide, and without edges to them. Tags and
 * properties are filtered like orphans: they stay only while linked to a visible note.
 */
export function applyGraphFileFilter(data: GraphData, options: GraphFileFilterOptions): GraphData {
  const byId = new Map(data.nodes.map((n) => [n.id, n]))
  const keep = new Set<string>()
  for (const node of data.nodes) if (node.type === 'file' && isKeptFile(node, options)) keep.add(node.id)
  // Tags/properties are shown while linked to a kept note.
  for (const edge of data.edges) {
    const source = byId.get(edge.source)
    const target = byId.get(edge.target)
    if (keep.has(edge.source) && target && target.type !== 'file') keep.add(target.id)
    if (keep.has(edge.target) && source && source.type !== 'file') keep.add(source.id)
  }
  let edges = data.edges.filter((e) => keep.has(e.source) && keep.has(e.target))
  if (!options.showOrphans) {
    const linked = new Set<string>()
    for (const e of edges) { linked.add(e.source); linked.add(e.target) }
    for (const id of [...keep]) if (!linked.has(id)) keep.delete(id)
    edges = edges.filter((e) => keep.has(e.source) && keep.has(e.target))
  }
  return { nodes: data.nodes.filter((n) => keep.has(n.id)), edges }
}

function isKeptFile(node: GraphNode, options: GraphFileFilterOptions): boolean {
  if (!node.exists) return !options.hideUnresolved
  if (!isNote(node) && !options.showAttachments) return false
  return !options.searchMatches || options.searchMatches.has(node.path ?? node.id)
}

/** Converts Obsidian's `{ a, rgb }` (rgb as 0xRRGGBB) to a CSS colour; `null` when malformed. */
export function obsidianColorToCss(color: unknown): string | null {
  if (typeof color !== 'object' || color === null) return null
  const { a, rgb } = color as { a?: unknown; rgb?: unknown }
  if (typeof rgb !== 'number' || !Number.isFinite(rgb)) return null
  const alpha = typeof a === 'number' && Number.isFinite(a) ? Math.min(1, Math.max(0, a)) : 1
  return `rgba(${(rgb >> 16) & 255}, ${(rgb >> 8) & 255}, ${rgb & 255}, ${alpha})`
}

/** Parses graph.json's `colorGroups`; entries without a query or a valid colour are skipped. */
export function parseColorGroups(value: unknown): GraphColorGroupSpec[] {
  if (!Array.isArray(value)) return []
  const groups: GraphColorGroupSpec[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const { query, color } = entry as { query?: unknown; color?: unknown }
    const css = obsidianColorToCss(color)
    if (typeof query === 'string' && query.trim() !== '' && css) groups.push({ query: query.trim(), color: css })
  }
  return groups
}

/** Paths one search query finds, and whether the search stopped at its limit. */
export async function fetchSearchMatches(
  apiClient: IGraphSearchApiClient,
  vaultId: string,
  query: string,
): Promise<{ paths: Set<string>; truncated: boolean }> {
  const raw = await apiClient.searchVault(vaultId, {
    query, caseSensitive: 'false', regex: 'false', contextLines: '0', maxResults: String(MAX_SEARCH_RESULTS),
  }) as { results?: Array<{ filePath?: unknown }>; truncated?: unknown }
  const paths = new Set<string>()
  for (const r of raw.results ?? []) if (typeof r.filePath === 'string') paths.add(r.filePath)
  return { paths, truncated: raw.truncated === true }
}

/** Colour per note path: the first group (in file order) whose query finds the note wins. */
export async function resolveGroupColors(
  apiClient: IGraphSearchApiClient,
  vaultId: string,
  groups: GraphColorGroupSpec[],
): Promise<{ colors: Map<string, string>; truncated: boolean }> {
  const results = await Promise.all(groups.map((g) => fetchSearchMatches(apiClient, vaultId, g.query)))
  const colors = new Map<string, string>()
  let truncated = false
  results.forEach((result, i) => {
    truncated ||= result.truncated
    const color = groups[i]?.color
    if (!color) return
    for (const path of result.paths) if (!colors.has(path)) colors.set(path, color)
  })
  return { colors, truncated }
}
