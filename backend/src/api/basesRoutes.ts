/**
 * Bases query routes — the metadata query surface the Bases feature consumes.
 *
 * A `.base` file is a normal vault file (read/written through the regular file
 * endpoints); the only Bases-specific backend logic is translating a parsed
 * base's filter/sort/column spec into a `LinkIndexService` query. This module
 * is that translation, kept deliberately thin.
 *
 * Route:
 *   POST /vaults/:vaultId/bases/query — resolve a base query to table rows
 *
 * Vault access is enforced by the shared vault-authorization middleware that
 * guards every `/api/v1/vaults/:vaultId/*` route (read level), so this handler
 * does not repeat the check. The route is additionally feature-gated on
 * `bases` at mount time in the composition root.
 */

import { Hono } from 'hono'
import type { Context } from 'hono'
import { z } from 'zod'
import type { ILinkIndex, BaseQueryNode, BaseQuerySpec } from '../link-index/index.js'
import type { IPropertyTypeService } from '../property-type/index.js'
import { declaredListKeys, mergeListKeys } from '../property-type/index.js'
import type { ILogger } from '../logger/index.js'

// ─── Types ───────────────────────────────────────────────────────────────────

interface ApiError {
  code: string
  message: string
  timestamp: string
}

interface BasesRoutesDeps {
  linkIndexResolver: (vaultId: string) => Promise<ILinkIndex | undefined>
  /**
   * Optional property-type registry source. When present, keys declared
   * `list`/`tags`/`aliases` are added to the query response's `listKeys`, so a
   * list-typed property with a single current value is still read as a list
   * even when no file in the vault happens to carry two values for it yet.
   */
  propertyTypeService?: IPropertyTypeService | undefined
  logger: ILogger
}


// ─── Validation ──────────────────────────────────────────────────────────────

const operatorSchema = z.enum(['eq', 'neq', 'contains', 'exists', 'empty', 'lt', 'lte', 'gt', 'gte'])

const conditionSchema = z.object({
  property: z.string().min(1).max(200).optional(),
  tag: z.string().min(1).max(200).optional(),
  path: z.string().min(1).max(500).optional(),
  file: z.enum(['name', 'ctime', 'mtime']).optional(),
  op: operatorSchema.optional(),
  value: z.union([z.string().max(1000), z.number(), z.boolean()]).optional(),
  not: z.boolean().optional(),
}).refine(
  // One condition tests one thing; `{}` (always false) or `{ tag, property }` (tag silently won) is a malformed request.
  (c) => [c.property, c.tag, c.path, c.file].filter((x) => x !== undefined).length === 1,
  { message: 'A condition needs exactly one of property, tag, path or file' },
)

/** Deepest and/or nesting accepted (the prefilter the frontend builds is a few levels deep). */
const MAX_FILTER_DEPTH = 16

/** Nesting depth of a validated filter node (a condition is depth 1). */
function filterDepth(node: unknown): number {
  if (node !== null && typeof node === 'object') {
    const group = (node as { and?: unknown[]; or?: unknown[] }).and ?? (node as { or?: unknown[] }).or
    if (Array.isArray(group)) return 1 + group.reduce<number>((max, child) => Math.max(max, filterDepth(child)), 0)
  }
  return 1
}

// Recursive filter node: a condition, or an `and`/`or` group. Zod needs a lazy
// type here because the node references itself.
const filterNodeSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.object({ and: z.array(filterNodeSchema).max(100) }),
    z.object({ or: z.array(filterNodeSchema).max(100) }),
    conditionSchema,
  ]),
)

const sortSchema = z.object({
  column: z.string().min(1).max(200),
  direction: z.enum(['asc', 'desc']).optional(),
})

const queryBodySchema = z.object({
  filters: filterNodeSchema.optional(),
  columns: z.array(z.string().min(1).max(200)).max(50),
  sort: z.array(sortSchema).max(10).optional(),
  limit: z.number().int().min(1).max(1000).optional(),
  fileColumns: z.array(z.string().min(1).max(50)).max(20).optional(),
  allProperties: z.boolean().optional(),
  linkFields: z.array(z.enum(['file.links', 'file.embeds', 'file.backlinks'])).max(3).optional(),
})

// ─── Helpers ─────────────────────────────────────────────────────────────────

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

// ─── Route Factory ───────────────────────────────────────────────────────────

/**
 * Creates a Hono sub-app with the Bases query route.
 */
export function createBasesRoutes(deps: BasesRoutesDeps): Hono {
  const { linkIndexResolver, propertyTypeService, logger } = deps
  const app = new Hono()

  // POST /vaults/:vaultId/bases/query — resolve a base query to table rows
  app.post('/vaults/:vaultId/bases/query', async (c: Context) => {
    const vaultId = c.req.param('vaultId') as string

    // The request is validated first: a malformed body is a 400 even while the index is still loading.
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }

    const parsed = queryBodySchema.safeParse(body)
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]
      const message = firstIssue !== undefined ? firstIssue.message : 'Invalid input'
      return c.json(createApiError('VALIDATION_ERROR', message), 400)
    }
    if (parsed.data.filters !== undefined && filterDepth(parsed.data.filters) > MAX_FILTER_DEPTH) {
      return c.json(createApiError('VALIDATION_ERROR', `Filter nesting deeper than ${MAX_FILTER_DEPTH} levels`), 400)
    }

    const linkIndex = await linkIndexResolver(vaultId)
    if (!linkIndex || !linkIndex.isReady()) {
      return c.json(createApiError('NOT_READY', 'Link index not yet available for this vault'), 503)
    }

    try {
      const spec: BaseQuerySpec = {
        filters: parsed.data.filters as BaseQueryNode | undefined,
        columns: parsed.data.columns,
        sort: parsed.data.sort,
        limit: parsed.data.limit,
        fileColumns: parsed.data.fileColumns,
        allProperties: parsed.data.allProperties,
        linkFields: parsed.data.linkFields,
      }

      const result = await linkIndex.queryForBase(spec)

      // Union the index-observed list keys with any declared list-typed keys
      // from the property-type registry, so a genuinely list-typed property
      // with a single current value is still treated as a list.
      if (propertyTypeService) {
        const merged = mergeListKeys(result.listKeys, await declaredListKeys(propertyTypeService, vaultId, logger))
        if (merged) result.listKeys = merged
      }

      return c.json(result, 200)
    } catch (error) {
      logger.error('Failed to run base query', { vaultId, error: String(error) })
      return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
    }
  })

  return app
}
