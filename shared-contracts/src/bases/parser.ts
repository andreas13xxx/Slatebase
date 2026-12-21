/**
 * Bases parser — validates and parses `.base` YAML files into a typed
 * `BaseDocument`, in the real Obsidian `.base` format (verified against
 * https://help.obsidian.md/bases/syntax, now obsidian.md/help/bases/syntax). Manual validation with `_unknown`
 * passthrough for forward compatibility, mirroring the Canvas parser.
 *
 * Filters are EXPRESSION STRINGS in `and`/`or`/`not` groups (the shared
 * expression engine evaluates them); `groupBy` is an object; `summaries` and
 * a view `limit` are preserved. The earlier invented object-condition schema
 * is gone — a `.base` still using it fails with a clear error (full migration,
 * no backward compatibility).
 */

import { parse as parseYaml } from 'yaml'
import type {
  BaseColumnMeta,
  BaseDocument,
  BaseFilterNode,
  BaseFormulas,
  BaseGroupBy,
  BaseParseResult,
  BaseProperties,
  BaseSortClause,
  BaseSummaries,
  BaseGroupValue,
  BaseValidationError,
  BaseView,
} from './types.js'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isString(v: unknown): v is string {
  return typeof v === 'string'
}

const VALID_SORT_DIRECTIONS = ['asc', 'desc']

/**
 * Extracts unknown properties from a parsed object: known keys are removed,
 * remaining keys collect into the returned record (or undefined if none).
 */
function extractUnknown(raw: Record<string, unknown>, knownKeys: string[]): Record<string, unknown> | undefined {
  const unknown: Record<string, unknown> = {}
  let hasUnknown = false
  for (const key of Object.keys(raw)) {
    if (!knownKeys.includes(key)) {
      unknown[key] = raw[key]
      hasUnknown = true
    }
  }
  return hasUnknown ? unknown : undefined
}

// ─── Filter parsing ─────────────────────────────────────────────────────────

/**
 * Parses a filter node: a string expression (leaf), or an `and`/`or`/`not`
 * group. A legacy object condition (`{property, op, value}`) is rejected with
 * a clear migration error.
 */
function parseFilterNode(raw: unknown, path: string, errors: BaseValidationError[]): BaseFilterNode | null {
  if (isString(raw)) return raw

  if (!isObject(raw)) {
    errors.push({ message: 'Filter node must be an expression string or an and/or/not group', path })
    return null
  }

  const groupKey = (['and', 'or', 'not'] as const).find((k) => Array.isArray(raw[k]))
  if (!groupKey) {
    // Most likely the removed object-condition schema.
    if ('property' in raw || 'tag' in raw || 'op' in raw || 'value' in raw) {
      errors.push({
        message: 'Legacy object filter condition is no longer supported — use an Obsidian expression string, e.g. \'status == "done"\'',
        path,
      })
    } else {
      errors.push({ message: 'Filter group must be one of: and, or, not (a list of nodes)', path })
    }
    return null
  }

  const children: BaseFilterNode[] = []
  ;(raw[groupKey] as unknown[]).forEach((child, i) => {
    const parsed = parseFilterNode(child, `${path}.${groupKey}[${i}]`, errors)
    if (parsed !== null) children.push(parsed)
  })
  if (groupKey === 'and') return { and: children }
  if (groupKey === 'or') return { or: children }
  return { not: children }
}

// ─── Formula / summaries / properties parsing ────────────────────────────────

function parseStringMap(raw: unknown, label: string, errors: BaseValidationError[]): Record<string, string> | undefined {
  if (raw === undefined) return undefined
  if (!isObject(raw)) {
    errors.push({ message: `${label} must be a mapping of id → string`, path: label })
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!isString(value)) {
      errors.push({ message: `${label} "${key}" must be a string`, path: `${label}.${key}` })
      continue
    }
    out[key] = value
  }
  return out
}

function parseFormulas(raw: unknown, errors: BaseValidationError[]): BaseFormulas | undefined {
  return parseStringMap(raw, 'formulas', errors)
}

function parseSummaries(raw: unknown, errors: BaseValidationError[], label = 'summaries'): BaseSummaries | undefined {
  return parseStringMap(raw, label, errors)
}

const COLUMN_META_KEYS = ['displayName']

function parseProperties(raw: unknown, errors: BaseValidationError[]): BaseProperties | undefined {
  if (raw === undefined) return undefined
  if (!isObject(raw)) {
    errors.push({ message: 'properties must be a mapping of column id → metadata', path: 'properties' })
    return undefined
  }
  const properties: BaseProperties = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!isObject(value)) {
      errors.push({ message: `property "${key}" metadata must be an object`, path: `properties.${key}` })
      continue
    }
    const meta: BaseColumnMeta = {}
    if (isString(value['displayName'])) meta.displayName = value['displayName']
    const _unknown = extractUnknown(value, COLUMN_META_KEYS)
    if (_unknown) meta._unknown = _unknown
    properties[key] = meta
  }
  return properties
}

// ─── View parsing ─────────────────────────────────────────────────────────────

const VIEW_KEYS = ['type', 'name', 'order', 'sort', 'groupBy', 'groupOrder', 'filters', 'limit', 'summaries', 'image', 'imageFit', 'imageAspectRatio', 'cardSize', 'columnWidth', 'rowHeight', 'markers', 'indentProperties', 'separator']

function parseSort(raw: unknown, path: string, errors: BaseValidationError[]): BaseSortClause[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) {
    errors.push({ message: 'view "sort" must be a list', path })
    return undefined
  }
  const clauses: BaseSortClause[] = []
  raw.forEach((entry, i) => {
    // Obsidian writes `{ property, direction: ASC|DESC }`; `column` is the older Slatebase spelling.
    const column = isObject(entry) ? (isString(entry['property']) ? entry['property'] : entry['column']) : undefined
    if (!isObject(entry) || !isString(column)) {
      errors.push({ message: 'sort clause must have a "property" string', path: `${path}[${i}]` })
      return
    }
    const clause: BaseSortClause = { column }
    if (entry['direction'] !== undefined) {
      const dir = isString(entry['direction']) ? entry['direction'].toLowerCase() : ''
      if (!VALID_SORT_DIRECTIONS.includes(dir)) {
        errors.push({ message: 'sort "direction" must be asc or desc', path: `${path}[${i}].direction` })
      } else {
        clause.direction = dir as 'asc' | 'desc'
      }
    }
    clauses.push(clause)
  })
  return clauses
}

function parseGroupBy(raw: unknown, path: string, errors: BaseValidationError[]): BaseGroupBy | undefined {
  if (raw === undefined) return undefined
  // Obsidian uses an object; tolerate a bare string as `{ property }`.
  if (isString(raw)) return { property: raw }
  if (!isObject(raw) || !isString(raw['property'])) {
    errors.push({ message: 'view "groupBy" must be an object with a "property" string', path })
    return undefined
  }
  const group: BaseGroupBy = { property: raw['property'] }
  if (isString(raw['direction'])) group.direction = raw['direction']
  return group
}

/** A `columnSize` map of its positive finite numbers (other entries are dropped), or undefined when none is left. */
function parseColumnSize(raw: unknown): Record<string, number> | undefined {
  if (!isObject(raw)) return undefined
  const entries = Object.entries(raw).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)
  if (entries.length === 0) return undefined
  // A prototype-less copy: a column named `__proto__` is an ordinary key.
  return Object.assign(Object.create(null) as Record<string, number>, Object.fromEntries(entries))
}

function parseView(raw: unknown, index: number, errors: BaseValidationError[]): BaseView | null {
  if (!isObject(raw)) {
    errors.push({ message: 'view must be an object', path: `views[${index}]` })
    return null
  }
  if (!isString(raw['type'])) {
    errors.push({ message: 'view missing required field: type', path: `views[${index}].type` })
    return null
  }

  const view: BaseView = { type: raw['type'] }
  if (isString(raw['name'])) view.name = raw['name']
  if (Array.isArray(raw['order']) && raw['order'].every(isString)) {
    view.order = raw['order'] as string[]
  } else if (raw['order'] !== undefined) {
    errors.push({ message: 'view "order" must be a list of column ids', path: `views[${index}].order` })
  }
  const sort = parseSort(raw['sort'], `views[${index}].sort`, errors)
  if (sort) view.sort = sort
  const groupBy = parseGroupBy(raw['groupBy'], `views[${index}].groupBy`, errors)
  if (groupBy) view.groupBy = groupBy
  if (raw['filters'] !== undefined) {
    const vf = parseFilterNode(raw['filters'], `views[${index}].filters`, errors)
    if (vf !== null) view.filters = vf
  }
  if (typeof raw['limit'] === 'number') {
    view.limit = raw['limit']
  } else if (raw['limit'] !== undefined) {
    errors.push({ message: 'view "limit" must be a number', path: `views[${index}].limit` })
  }
  if (Array.isArray(raw['groupOrder'])) {
    const items = raw['groupOrder']
    if (items.every((v) => v === null || ['string', 'number', 'boolean'].includes(typeof v))) {
      view.groupOrder = items as BaseGroupValue[]
    } else {
      errors.push({ message: 'view "groupOrder" must be a list of values', path: `views[${index}].groupOrder` })
    }
  } else if (raw['groupOrder'] !== undefined) {
    errors.push({ message: 'view "groupOrder" must be a list', path: `views[${index}].groupOrder` })
  }
  if (isString(raw['image'])) view.image = raw['image']
  if (isString(raw['imageFit'])) view.imageFit = raw['imageFit']
  if (typeof raw['imageAspectRatio'] === 'number') view.imageAspectRatio = raw['imageAspectRatio']
  if (typeof raw['cardSize'] === 'number') view.cardSize = raw['cardSize']
  if (typeof raw['columnWidth'] === 'number') view.columnWidth = raw['columnWidth']
  if (isString(raw['rowHeight'])) view.rowHeight = raw['rowHeight']
  if (isString(raw['markers'])) view.markers = raw['markers']
  if (typeof raw['indentProperties'] === 'boolean') view.indentProperties = raw['indentProperties']
  if (isString(raw['separator'])) view.separator = raw['separator']
  for (const key of ['rowHeight', 'markers', 'separator'] as const) {
    if (raw[key] !== undefined && !isString(raw[key])) {
      errors.push({ message: `view "${key}" must be a string`, path: `views[${index}].${key}` })
    }
  }
  // A wrongly typed option is reported (a visible parse warning) rather than dropped without a word.
  for (const key of ['image', 'imageFit'] as const) {
    if (raw[key] !== undefined && !isString(raw[key])) {
      errors.push({ message: `view "${key}" must be a string`, path: `views[${index}].${key}` })
    }
  }
  for (const key of ['imageAspectRatio', 'cardSize', 'columnWidth'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'number') {
      errors.push({ message: `view "${key}" must be a number`, path: `views[${index}].${key}` })
    }
  }
  if (raw['indentProperties'] !== undefined && typeof raw['indentProperties'] !== 'boolean') {
    errors.push({ message: 'view "indentProperties" must be true or false', path: `views[${index}].indentProperties` })
  }
  const summaries = parseSummaries(raw['summaries'], errors, `views[${index}].summaries`)
  if (summaries) view.summaries = summaries

  // `columnSize` (column id → width in px) is typed only when it is well-formed; anything else stays
  // in `_unknown` and round-trips untouched instead of being dropped.
  const columnSize = parseColumnSize(raw['columnSize'])
  if (columnSize) view.columnSize = columnSize

  const _unknown = extractUnknown(raw, columnSize ? [...VIEW_KEYS, 'columnSize'] : VIEW_KEYS)
  if (_unknown) view._unknown = _unknown

  return view
}

// ─── Main parser ──────────────────────────────────────────────────────────────

const TOP_LEVEL_KEYS = ['filters', 'formulas', 'properties', 'summaries', 'views']

/**
 * Parses a `.base` YAML string into a typed `BaseDocument`.
 *
 * A document with recoverable issues still returns `success: true` with a
 * non-fatal `errors` list; only unparseable YAML or a non-object root fails.
 */
export function parseBase(yaml: string): BaseParseResult {
  let raw: unknown
  try {
    raw = parseYaml(yaml)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid YAML'
    return { success: false, errors: [{ message: `YAML parse error: ${message}` }] }
  }

  // An empty document parses to null/undefined — treat as an empty base.
  if (raw === null || raw === undefined) {
    return { success: true, document: { views: [] } }
  }

  if (!isObject(raw)) {
    return { success: false, errors: [{ message: 'Base must be a YAML mapping' }] }
  }

  const errors: BaseValidationError[] = []

  const filters = raw['filters'] !== undefined
    ? parseFilterNode(raw['filters'], 'filters', errors) ?? undefined
    : undefined
  const formulas = parseFormulas(raw['formulas'], errors)
  const properties = parseProperties(raw['properties'], errors)
  const summaries = parseSummaries(raw['summaries'], errors)

  const views: BaseView[] = []
  if (raw['views'] !== undefined) {
    if (!Array.isArray(raw['views'])) {
      errors.push({ message: 'views must be a list', path: 'views' })
    } else {
      raw['views'].forEach((v, i) => {
        const view = parseView(v, i, errors)
        if (view) views.push(view)
      })
    }
  }

  const _unknown = extractUnknown(raw, TOP_LEVEL_KEYS)

  const document: BaseDocument = { views }
  if (filters !== undefined) document.filters = filters
  if (formulas) document.formulas = formulas
  if (properties) document.properties = properties
  if (summaries) document.summaries = summaries
  if (_unknown) document._unknown = _unknown

  return { success: true, document, errors: errors.length > 0 ? errors : undefined }
}
