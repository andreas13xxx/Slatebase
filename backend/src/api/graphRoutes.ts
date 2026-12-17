// Graph Routes — Route module for knowledge graph API endpoints

import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { GraphData, ILinkIndex } from '../link-index/types.js'
import type { UserIgnoreMatcher, UserIgnoreResolver } from '../obsidian-config/user-ignore.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { ILogger } from '../logger/index.js'
import type { RouteModule } from './index.js'

// --- Helper: API Error Response ---

interface ApiError {
  code: string
  message: string
  timestamp: string
}

/**
 * Creates a structured API error response object.
 */
function createApiError(code: string, message: string): ApiError {
  return {
    code,
    message,
    timestamp: new Date().toISOString(),
  }
}

// --- Zod Schemas ---

/**
 * Schema for the `path` query parameter on the backlinks endpoint.
 * Must be a non-empty string.
 */
const backlinkPathSchema = z.object({
  path: z.string().min(1, 'path query parameter must not be empty'),
})

/**
 * Schema for GET /graph query parameters.
 */
const graphQuerySchema = z.object({
  includeTags: z.enum(['true', 'false']).optional(),
  includeProperties: z.string().optional(),
}).strict().catch({ includeTags: undefined, includeProperties: undefined })

/**
 * Removes the vault's excluded files from a graph, as Obsidian's graph view does: their nodes go, so do
 * the edges that touched them, and a tag or property node that no edge reaches any more goes with them.
 * Returns the input itself when no filter applies.
 */
export function omitExcludedFromGraph(graph: GraphData, isExcluded: UserIgnoreMatcher): GraphData {
  const removed = new Set<string>()
  for (const node of graph.nodes) {
    if (node.type === 'file' && isExcluded(node.path ?? node.id)) removed.add(node.id)
  }
  if (removed.size === 0) return graph
  const edges = graph.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target))
  const reached = new Set<string>()
  for (const e of edges) { reached.add(e.source); reached.add(e.target) }
  const nodes = graph.nodes.filter((n) => !removed.has(n.id) && (n.type === 'file' || reached.has(n.id)))
  return { nodes, edges }
}

// --- GraphRouteDependencies ---

/**
 * Dependencies required by the graph route module.
 */
export interface GraphRouteDependencies {
  /** Factory to get the ILinkIndex instance for a given vaultId. */
  getLinkIndex: (vaultId: string) => ILinkIndex | undefined
  accessControl: IVaultAccessControl
  vaultRegistry: IVaultRegistry
  logger: ILogger
  /** The vault's "Excluded files" (app.json `userIgnoreFilters`); matching files are left out of the graph. */
  userIgnore?: UserIgnoreResolver
}

// --- GraphRouteModule ---

/**
 * Route module for knowledge graph endpoints.
 * Registers routes under /vaults/:vaultId/graph, /vaults/:vaultId/graph/meta,
 * /vaults/:vaultId/backlinks, and /vaults/:vaultId/tags.
 * Requires read or write permission on the vault.
 */
export class GraphRouteModule implements RouteModule {
  private readonly getLinkIndex: (vaultId: string) => ILinkIndex | undefined
  private readonly logger: ILogger
  private readonly userIgnore: UserIgnoreResolver | undefined

  constructor(deps: GraphRouteDependencies) {
    this.getLinkIndex = deps.getLinkIndex
    this.userIgnore = deps.userIgnore
    this.logger = deps.logger
  }

  /**
   * Registers graph routes on the provided Hono router.
   */
  register(router: Hono): void {
    router.get('/vaults/:vaultId/graph', (c) => this.getGraph(c))
    router.get('/vaults/:vaultId/graph/meta', (c) => this.getGraphMeta(c))
    router.get('/vaults/:vaultId/backlinks', (c) => this.getBacklinks(c))
    router.get('/vaults/:vaultId/tags', (c) => this.getTags(c))
    router.get('/vaults/:vaultId/aliases', (c) => this.getAliases(c))
  }

  // ─── Route Handlers ──────────────────────────────────────────────────────

  /**
   * GET /vaults/:vaultId/graph
   * Returns the full graph structure (nodes + edges) for the vault.
   * Supports optional query parameters:
   * - `includeTags=true` — include tag nodes and edges
   * - `includeProperties=key1,key2` — include property nodes for specific keys
   * Requires read or write permission. Triggers lazy-init if index not ready.
   * Returns empty graph for vaults without a link index.
   */
  private async getGraph(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    const linkIndex = this.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      return c.json({ nodes: [], edges: [] }, 200)
    }

    // Lazy-init: if index not ready, trigger rebuild then respond
    if (!linkIndex.isReady()) {
      this.logger.info('Link index not ready, triggering rebuild', { vaultId })
      await linkIndex.rebuild()
    }

    // Parse query parameters (invalid values are silently ignored via .catch())
    const rawQuery = {
      includeTags: c.req.query('includeTags'),
      includeProperties: c.req.query('includeProperties'),
    }
    const parsed = graphQuerySchema.parse(rawQuery)

    const options = {
      includeTags: parsed.includeTags === 'true',
      includePropertyKeys: parsed.includeProperties
        ? parsed.includeProperties.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
        : undefined,
    }

    const graphData = linkIndex.getGraph(options)
    const isExcluded = (await this.userIgnore?.(vaultId)) ?? (() => false)
    return c.json(omitExcludedFromGraph(graphData, isExcluded), 200)
  }

  /**
   * GET /vaults/:vaultId/graph/meta
   * Returns aggregated metadata (tags with counts, property keys with counts).
   * Useful for populating the graph settings panel.
   * Requires read or write permission. Triggers lazy-init if index not ready.
   */
  private async getGraphMeta(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    const linkIndex = this.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      return c.json({ tags: [], propertyKeys: [] }, 200)
    }

    if (!linkIndex.isReady()) {
      this.logger.info('Link index not ready, triggering rebuild', { vaultId })
      await linkIndex.rebuild()
    }

    const meta = linkIndex.getGraphMeta()
    return c.json(meta, 200)
  }

  /**
   * GET /vaults/:vaultId/backlinks?path=<filePath>
   * Returns all files that link to the specified file path.
   * Requires read or write permission. Triggers lazy-init if index not ready.
   * Returns empty backlinks array for unknown file paths (200).
   */
  private async getBacklinks(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    // Validate path query parameter with Zod
    const rawPath = c.req.query('path')
    const parsed = backlinkPathSchema.safeParse({ path: rawPath })

    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      const message = firstIssue ? firstIssue.message : 'Validation failed'
      const apiError = createApiError('INVALID_PATH', message)
      return c.json(apiError, 400)
    }

    const filePath = parsed.data.path

    const linkIndex = this.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      return c.json({ path: filePath, backlinks: [] }, 200)
    }

    if (!linkIndex.isReady()) {
      this.logger.info('Link index not ready, triggering rebuild', { vaultId })
      await linkIndex.rebuild()
    }

    const backlinks = linkIndex.getBacklinks(filePath)
    return c.json({ path: filePath, backlinks }, 200)
  }

  /**
   * GET /vaults/:vaultId/tags
   * Returns all tags found across all files in the vault.
   * Uses the link index for tag data (extracted during indexing).
   * Requires read or write permission.
   * Returns empty array for vaults with no tags.
   */
  private async getTags(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    const linkIndex = this.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      return c.json({ tags: [] }, 200)
    }

    if (!linkIndex.isReady()) {
      this.logger.info('Link index not ready, triggering rebuild', { vaultId })
      await linkIndex.rebuild()
    }

    // Use getGraphMeta to get tag data, then augment with file lists from graph
    const meta = linkIndex.getGraphMeta()

    // For backward compat, the tags endpoint also returns the `files` array.
    // We get this from the graph with includeTags=true.
    const graph = linkIndex.getGraph({ includeTags: true })

    // Build tag → files mapping from graph edges
    const tagFiles = new Map<string, string[]>()
    for (const edge of graph.edges) {
      if (edge.type === 'tag') {
        // target is `tag:<name>`, source is the file path
        const tagName = edge.target.slice(4) // remove 'tag:' prefix
        const existing = tagFiles.get(tagName)
        if (existing) {
          existing.push(edge.source)
        } else {
          tagFiles.set(tagName, [edge.source])
        }
      }
    }

    const tags = meta.tags.map((tag) => ({
      name: tag.name,
      count: tag.count,
      files: tagFiles.get(tag.name) ?? [],
    }))

    return c.json({ tags }, 200)
  }

  /**
   * GET /vaults/:vaultId/aliases
   * Returns the full alias→path list for the vault, built from the `aliases`
   * frontmatter property index. Each entry maps one declared alias value to one
   * file path; a file with several aliases yields one entry per alias, and the
   * same alias on several files yields one entry per file.
   * Requires read or write permission. Triggers lazy-init if index not ready.
   * Returns an empty list for vaults without a link index or without aliases.
   */
  private async getAliases(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    const linkIndex = this.getLinkIndex(vaultId)
    if (linkIndex === undefined) {
      return c.json({ aliases: [] }, 200)
    }

    if (!linkIndex.isReady()) {
      this.logger.info('Link index not ready, triggering rebuild', { vaultId })
      await linkIndex.rebuild()
    }

    // Build the alias → path list from the `aliases` property index.
    // getPropertyValues returns each distinct alias value; getFilesByProperty
    // returns every file declaring that value. A high limit covers any realistic
    // vault (aliases are far fewer than notes).
    const aliases: Array<{ alias: string; path: string }> = []
    const values = linkIndex.getPropertyValues('aliases', 100000)
    for (const { value } of values) {
      const paths = linkIndex.getFilesByProperty('aliases', value)
      for (const path of paths) {
        aliases.push({ alias: value, path })
      }
    }

    return c.json({ aliases }, 200)
  }
}

// --- Factory Function ---

/**
 * Creates a GraphRouteModule instance with the provided dependencies.
 * This is the primary entry point for wiring graph routes into the application.
 */
export function createGraphRoutes(deps: GraphRouteDependencies): GraphRouteModule {
  return new GraphRouteModule(deps)
}
