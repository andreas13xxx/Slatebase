// MCP Tool Handler — query_base
//
// Evaluates an Obsidian-compatible `.base` file server-side: reads and parses
// it, fetches candidate rows (with property + file metadata) from the link
// index, applies the base's filters with the shared expression engine from
// `@slatebase/shared-contracts` (the same code the frontend runs), evaluates
// formula columns and returns the resulting table as JSON.

import fs from 'node:fs/promises'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  parseBase,
  buildQuerySpec,
  buildHostQuerySpec,
  wireRowToBaseRow,
  filterRows,
  evaluateFormulaColumn,
  formatFormulaValue,
  computeSummaries,
  rowContext,
  isLink,
  UnsupportedRegexError,
} from '@slatebase/shared-contracts'
// Side effect: every `.base` regex in this process compiles with RE2 (linear time, no ReDoS).
import './regex-engine.js'
import type { BaseDocument, BaseRow, BaseView, FormulaValue } from '@slatebase/shared-contracts'
import { VaultNotFoundError, VaultAccessDeniedError } from '../business/index.js'
import { PathTraversalError } from '../vault/index.js'
import type { ILinkIndex, BaseQuerySpec } from '../link-index/index.js'
import type { ToolHandlerDeps } from './tool-handlers.js'
import { mergeListKeys } from '../property-type/index.js'
import { mcpToolError, mcpToolSuccess } from './tool-results.js'
import { resolveContainedPath } from './real-path.js'
import {
  MCP_ERROR_ACCESS_DENIED,
  MCP_ERROR_NOT_FOUND,
  MCP_ERROR_FILE_TOO_LARGE,
  MCP_ERROR_INVALID_PARAMS,
  MCP_ERROR_STORAGE,
} from './error-codes.js'

const READ_ATTEMPTS = 3
const READ_RETRY_DELAY_MS = 50

/** Reads a text file, retrying transient lock errors (EPERM/EACCES/EBUSY). */
async function readWithRetry(file: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fs.readFile(file, 'utf-8')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const transient = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
      if (!transient || attempt >= READ_ATTEMPTS) throw error
      await new Promise((resolve) => setTimeout(resolve, READ_RETRY_DELAY_MS * attempt))
    }
  }
}

/** Largest `.base` file `query_base` reads (1 MiB). */
const MAX_BASE_FILE_SIZE = 1024 * 1024
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 1000

/** Picks the requested view by name, or the first one (a synthetic table when the base has none). */
function selectView(doc: BaseDocument, name: string | undefined): BaseView | { error: string } {
  const views = doc.views ?? []
  if (name === undefined) return views[0] ?? { type: 'table' }
  const found = views.find((v) => v.name === name)
  if (found) return found
  const known = views.map((v) => v.name).filter((n): n is string => n !== undefined)
  return { error: `View not found: ${name}. Available views: ${known.length > 0 ? known.join(', ') : '(none named)'}` }
}

/**
 * Column ids to output: the view's explicit order, else the declared properties
 * plus formulas. A cards view's `groupBy` property is always included so a
 * client can actually group the rows.
 */
function outputColumns(doc: BaseDocument, view: BaseView): string[] {
  const columns = view.order && view.order.length > 0
    ? [...view.order]
    : ['file.name', ...Object.keys(doc.properties ?? {}), ...Object.keys(doc.formulas ?? {}).map((f) => `formula.${f}`)]
  const groupBy = view.groupBy?.property
  if (groupBy !== undefined && !columns.includes(groupBy)) columns.push(groupBy)
  return columns
}

/** A value as JSON: numbers, booleans and text stay as they are, lists element-wise, the rest as its text. */
function toJsonValue(v: FormulaValue): unknown {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (Array.isArray(v)) return v.map(toJsonValue)
  if (isLink(v)) return v.path
  return formatFormulaValue(v)
}

/**
 * One cell as JSON. Formulas are evaluated and shown as their text; every other column is resolved
 * the way the engine (and so the web UI) resolves it: `file.path`/`file.folder`/…, the `note.`
 * prefix, typed values, and a property that is a list in this vault stays a list with one value.
 */
function cellValue(doc: BaseDocument, row: BaseRow, column: string, thisRow?: BaseRow): unknown {
  const formulaId = column.startsWith('formula.') ? column.slice('formula.'.length) : column
  if (doc.formulas && formulaId in doc.formulas) {
    const r = evaluateFormulaColumn(doc, row, formulaId, thisRow)
    return r.ok ? formatFormulaValue(r.value) : `#ERR: ${r.error}`
  }
  try {
    return toJsonValue(rowContext(row, doc, thisRow).resolve(column))
  } catch (err) {
    return `#ERR: ${err instanceof Error ? err.message : String(err)}`
  }
}

/** Maps the wire spec the shared engine builds to the link index's own spec type. */
function toIndexSpec(wireSpec: ReturnType<typeof buildQuerySpec>): BaseQuerySpec {
  return {
    columns: wireSpec.columns,
    sort: wireSpec.sort,
    filters: wireSpec.filters as BaseQuerySpec['filters'],
    fileColumns: wireSpec.fileColumns,
    // A base reading `file.properties` needs every property of each note, not only the columns.
    allProperties: wireSpec.allProperties,
    linkFields: wireSpec.linkFields,
  }
}

/** A vault-relative note path usable as a lookup key: no traversal, no absolute path, no NUL. */
function isSafeHostPath(path: string): boolean {
  return path.length > 0 && path.length <= 4096 && !path.startsWith('/') && !path.includes('\\') && !path.includes('\0')
    && path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** Outcome of the host lookup: whether the base reads `this` at all, and the row when it was found. */
interface HostLookup {
  /** False when no expression of the base references `this` (then nothing was looked up). */
  used: boolean
  row?: BaseRow
}

/**
 * Loads the row `this` refers to (the note a base is embedded in). A failing lookup degrades to
 * "not found" (logged) instead of failing the whole call: the base is still evaluable, `this` is
 * just empty, and the response says so.
 */
async function fetchHostRow(
  linkIndex: ILinkIndex,
  logger: ToolHandlerDeps['logger'],
  doc: BaseDocument,
  view: BaseView,
  hostPath: string,
): Promise<HostLookup> {
  const spec = buildHostQuerySpec(doc, view, hostPath)
  if (spec === null) return { used: false }
  try {
    const result = await linkIndex.queryForBase(toIndexSpec(spec))
    // The path is a backend glob and may match more than the host: take the exact path.
    const wire = result.rows.find((r) => r.path === hostPath)
    if (!wire) return { used: true }
    const listKeys = result.listKeys && result.listKeys.length > 0 ? new Set(result.listKeys) : undefined
    return { used: true, row: wireRowToBaseRow(wire, listKeys) }
  } catch (error) {
    logger.warn('query_base could not load the this-note', { error: error instanceof Error ? error.message : String(error) })
    return { used: true }
  }
}

export function registerQueryBase(
  server: McpServer,
  deps: ToolHandlerDeps,
  linkIndexResolver: (vaultId: string) => Promise<ILinkIndex | undefined>,
): void {
  server.tool(
    'query_base',
    'Evaluate a Bases (.base) file and return its rows as a table: applies the base filters, formulas, sort and limit of one view and returns the view\'s columns for every matching note.',
    {
      vaultId: z.string().min(1, 'vaultId is required').max(128),
      path: z.string().min(1, 'Path of the .base file is required').max(4096),
      view: z.string()
        .max(500)
        .optional()
        .describe('Name of the view to evaluate. Defaults to the first view of the base.'),
      limit: z.number()
        .int('limit must be an integer')
        .min(1, 'limit must be at least 1')
        .max(MAX_LIMIT, `limit must not exceed ${MAX_LIMIT}`)
        .optional()
        .default(DEFAULT_LIMIT)
        .describe('Maximum rows to return (applied on top of the view\'s own limit).'),
      thisPath: z.string()
        .max(4096)
        .optional()
        .describe('Vault-relative path of a note to use as `this` in the base\'s filters and formulas (as if the base were embedded in that note). Without it, `this` is empty.'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // Like the REST route, which the `bases` toggle switches off too.
        if (deps.isBasesEnabled && !deps.isBasesEnabled()) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Bases is switched off on this server (feature toggle "bases")')
        }

        try {
          await deps.vaultAccessControl.checkReadAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        if (!args.path.toLowerCase().endsWith('.base')) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Path must point to a .base file')
        }

        let resolvedPath: string
        try {
          resolvedPath = await resolveContainedPath(deps.vaultService, args.vaultId, args.path, deps.logger)
        } catch (error) {
          if (error instanceof PathTraversalError) return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
          if (error instanceof VaultNotFoundError) return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          throw error
        }

        let stat: Awaited<ReturnType<typeof fs.stat>>
        try {
          stat = await fs.stat(resolvedPath)
        } catch {
          return mcpToolError(MCP_ERROR_NOT_FOUND, 'Resource not found')
        }
        if (!stat.isFile()) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Path must point to a .base file')
        }
        // A `.base` is a small YAML file; the general MCP file limit (16 MB) is far above any real one.
        const maxBaseSize = Math.min(deps.mcpConfig.maxFileSize, MAX_BASE_FILE_SIZE)
        if (stat.size > maxBaseSize) {
          return mcpToolError(MCP_ERROR_FILE_TOO_LARGE, `File too large: ${stat.size} bytes (max: ${maxBaseSize} bytes)`)
        }

        let content: string
        try {
          content = await readWithRetry(resolvedPath)
        } catch (error) {
          // A failed read is "unknown", never "gone" (EPERM/EACCES from
          // antivirus/OneDrive is routine on Windows) — say so explicitly.
          deps.logger.warn('query_base could not read the base file', { error: error instanceof Error ? error.message : String(error) })
          return mcpToolError(MCP_ERROR_STORAGE, 'Could not read the .base file (temporarily locked?) — try again')
        }

        const parsed = parseBase(content)
        if (!parsed.success) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, `Invalid .base file: ${parsed.errors.map((e) => e.message).join('; ')}`)
        }
        const doc = parsed.document

        const view = selectView(doc, args.view)
        if ('error' in view) return mcpToolError(MCP_ERROR_INVALID_PARAMS, view.error)

        const linkIndex = await linkIndexResolver(args.vaultId)
        if (!linkIndex || !linkIndex.isReady()) {
          return mcpToolError(MCP_ERROR_STORAGE, 'Link index not yet available for this vault')
        }

        // Filters + limit are evaluated here, not by the index (see buildQuerySpec).
        // The wire spec's `filters` is the conservative structured prefilter,
        // structurally a BaseQueryNode (property/tag/path/op/value + and/or).
        if (args.thisPath !== undefined && !isSafeHostPath(args.thisPath)) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid thisPath')
        }
        // The host lookup and the candidate query are independent: run them together.
        const [host, candidates] = await Promise.all([
          args.thisPath !== undefined ? fetchHostRow(linkIndex, deps.logger, doc, view, args.thisPath) : Promise.resolve(undefined),
          linkIndex.queryForBase(toIndexSpec(buildQuerySpec(doc, view))),
        ])
        const thisRow = host?.row
        // The same list keys as the REST route: observed by the index plus declared in the registry.
        const listKeys = deps.listKeysFor
          ? mergeListKeys(candidates.listKeys, await deps.listKeysFor(args.vaultId))
          : candidates.listKeys
        const { rows, total, truncated: candidatesTruncated, filterErrors } = filterRows(candidates.rows, doc, view, candidates.truncated, listKeys, thisRow)

        const returned = rows.slice(0, args.limit)
        // `filterRows` counts matches before the view's own limit. The view limit
        // is part of the base's definition, not a truncation: report what the
        // view shows, so `truncated` only reflects the caller's `limit`.
        const available = rows.length
        const columns = outputColumns(doc, view)

        // Column summaries over ALL matched rows (not just the returned page),
        // so a Sum/Average/Count reflects the whole filtered set.
        const summaryMap = computeSummaries(rows, view, doc, thisRow)
        const summaries = Object.fromEntries(
          Object.entries(summaryMap).map(([col, s]) => [col, s.error !== undefined
            ? { summary: s.summary, value: null, error: s.error }
            : { summary: s.summary, value: formatFormulaValue(s.value) }]),
        )

        return mcpToolSuccess({
          base: args.path,
          view: { name: view.name ?? null, type: view.type },
          columns,
          rows: returned.map((row) => ({
            path: row.path,
            cells: Object.fromEntries(columns.map((c) => [c, cellValue(doc, row, c, thisRow)])),
          })),
          // Echo the host so a client can tell "this was empty" from "the note is not indexed".
          // `thisUsed` is false for a base that never mentions `this` (then `thisFound` is omitted:
          // nothing was looked up, so "not found" would be a claim about a lookup that never ran).
          ...(args.thisPath !== undefined
            ? { thisPath: args.thisPath, thisUsed: host?.used ?? false, ...(host?.used ? { thisFound: thisRow !== undefined } : {}) }
            : {}),
          total: available,
          matches: total,
          returned: returned.length,
          // Truncated if the caller's limit cut rows OR the backend hit its
          // candidate cap (then matches beyond the cap were never evaluated).
          truncated: returned.length < available || candidatesTruncated,
          ...(candidatesTruncated ? { candidateCapHit: true } : {}),
          ...(Object.keys(summaries).length > 0 ? { summaries } : {}),
          // A filter that cannot be evaluated matches nothing; say which one, so "0 rows" is explained.
          ...(filterErrors.length > 0 ? { filterErrors } : {}),
          ...(parsed.errors && parsed.errors.length > 0
            ? { warnings: parsed.errors.map((e) => e.message) }
            : {}),
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        // A filter regex RE2 cannot run (lookaround/backreference): say so instead of "no rows".
        if (error instanceof UnsupportedRegexError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, error.message)
        }
        deps.logger.error('query_base failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to evaluate base')
      }
    },
  )
}
