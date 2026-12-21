/**
 * Bases column summaries — the aggregate row shown under a table column (and in
 * a card group header). Pure logic shared by the frontend table/card views and
 * the backend MCP `query_base` tool, so both compute identical totals.
 *
 * Covers Obsidian's built-in summary functions (the summaries table on help.obsidian.md/bases/syntax):
 *   - All types: Count, Empty, Filled, Unique
 *   - Numbers:   Sum, Average, Min, Max, Median, Range, Stddev
 *   - Dates:     Earliest, Latest, Range
 *   - Checkbox:  Checked, Unchecked
 *
 * Custom summaries: a name defined in the base's top-level `summaries:` map is a
 * formula over the column's `values` list (`values.mean().round(3)`,
 * `values.reduce(acc + value, 0)`). An unknown summary name or a failing custom
 * formula yields `null` with an `error` the view shows, never a thrown exception.
 * `Count` and `Avg` are Slatebase additions (Obsidian: `Filled`, `Average`).
 */

import type { BaseDocument, BaseRow, BaseView } from './types.js'
import { rowContext } from './base-eval.js'
import type { FormulaValue } from './formula/functions.js'
import { toDate, toNumber, isDuration, durationMs, makeDuration } from './formula/functions.js'
import { evaluateFormula } from './formula/evaluator.js'

/** One computed summary: the function that was applied and its resulting value. */
export interface ColumnSummary {
  /** The summary function name as stored in the base (e.g. `Average`). */
  summary: string
  /** The aggregate value, or null when it is not computable for this column. */
  value: FormulaValue
  /** Why there is no value: an unknown summary name or a failing custom summary formula. */
  error?: string
}

/** Column id → computed summary, for every column the view assigns a summary to. */
export type ComputedSummaries = Record<string, ColumnSummary>

/** Canonical (lowercase) summary names, so `Average`/`average`/`AVERAGE` all match. */
const KNOWN_SUMMARIES: ReadonlySet<string> = new Set([
  'count',
  'empty',
  'filled',
  'unique',
  'sum',
  'average',
  'avg',
  'min',
  'max',
  'median',
  'range',
  'stddev',
  'earliest',
  'latest',
  'checked',
  'unchecked',
])

/**
 * Computes the summary for every column the view assigns one to, over the given
 * rows (already filtered + typed). Values are resolved via the shared row
 * context, so a summary works over a property OR a formula column alike.
 */
export function computeSummaries(rows: BaseRow[], view: BaseView, doc: BaseDocument, thisRow?: BaseRow): ComputedSummaries {
  const assignments = view.summaries
  if (!assignments) return {}

  const out: ComputedSummaries = {}
  for (const [column, summaryName] of Object.entries(assignments)) {
    const values = resolveColumnValues(rows, column, doc, thisRow)
    // A name defined in the top-level `summaries:` map is a custom formula over `values`.
    const custom = doc.summaries?.[summaryName]
    if (custom !== undefined) {
      const r = evaluateFormula(custom, { resolve: (name) => (name === 'values' ? values : null) })
      out[column] = r.ok ? { summary: summaryName, value: r.value } : { summary: summaryName, value: null, error: r.error }
    } else if (!KNOWN_SUMMARIES.has(summaryName.trim().toLowerCase())) {
      out[column] = { summary: summaryName, value: null, error: `Unknown summary '${summaryName}'` }
    } else {
      out[column] = { summary: summaryName, value: computeOne(summaryName, values) }
    }
  }
  return out
}

/**
 * Resolves one column's value for every row. A row whose formula fails contributes null, like an
 * empty cell (the cell itself shows the formula error). `thisRow` is the host note, so a column
 * that reads `this.*` sums the same values the cells show.
 */
function resolveColumnValues(rows: BaseRow[], column: string, doc: BaseDocument, thisRow?: BaseRow): FormulaValue[] {
  return rows.map((row) => {
    try {
      return rowContext(row, doc, thisRow).resolve(column)
    } catch {
      return null
    }
  })
}

/** True when a value counts as "empty" (no value) for Empty/Filled/Count semantics. */
function isEmpty(v: FormulaValue): boolean {
  if (v === null) return true
  if (typeof v === 'string') return v.trim() === ''
  if (Array.isArray(v)) return v.length === 0
  return false
}

/** Extracts the finite numbers from a value list (strings parsed, non-numbers dropped). */
function toNumbers(values: FormulaValue[]): number[] {
  const nums: number[] = []
  for (const v of values) {
    if (typeof v === 'number' && Number.isFinite(v)) {
      nums.push(v)
    } else if (isDuration(v)) {
      nums.push(durationMs(v))
    } else if (typeof v === 'string') {
      // The same reading as the engine's `toNumber` (plain decimals only, no `0x10` or `Infinity`).
      const n = toNumber(v)
      if (n !== null && Number.isFinite(n)) nums.push(n)
    }
  }
  return nums
}

/** Extracts the parseable dates from a value list. */
function toDates(values: FormulaValue[]): Date[] {
  const dates: Date[] = []
  for (const v of values) {
    const d = toDate(v)
    if (d && !Number.isNaN(d.getTime())) dates.push(d)
  }
  return dates
}

/** True when a value is a boolean-true checkbox (or its common string forms). */
function isChecked(v: FormulaValue): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase()
    return s === 'true' || s === 'yes' || s === 'checked'
  }
  return false
}

/**
 * Applies one summary function to a column's values. Numeric aggregates over a
 * non-numeric column return null (no value, not an error — R3.4); an unknown
 * summary name returns null too.
 */
function computeOne(summaryName: string, values: FormulaValue[]): FormulaValue {
  const name = summaryName.trim().toLowerCase()
  if (!KNOWN_SUMMARIES.has(name)) return null

  switch (name) {
    case 'count':
      return values.length
    case 'empty':
      return values.filter(isEmpty).length
    case 'filled':
      return values.filter((v) => !isEmpty(v)).length
    case 'unique': {
      const seen = new Set<string>()
      for (const v of values) {
        if (isEmpty(v)) continue
        seen.add(JSON.stringify(v))
      }
      return seen.size
    }
    case 'checked':
      return values.filter(isChecked).length
    case 'unchecked':
      // "off" = present but not checked; an empty value is neither on nor off.
      return values.filter((v) => !isEmpty(v) && !isChecked(v)).length
    case 'sum': {
      const nums = toNumbers(values)
      return nums.reduce((a, b) => a + b, 0)
    }
    case 'average':
    case 'avg': {
      const nums = toNumbers(values)
      if (nums.length === 0) return null
      return nums.reduce((a, b) => a + b, 0) / nums.length
    }
    case 'min': {
      const nums = toNumbers(values)
      return nums.length === 0 ? null : smallest(nums)
    }
    case 'max': {
      const nums = toNumbers(values)
      return nums.length === 0 ? null : largest(nums)
    }
    case 'median': {
      const nums = toNumbers(values).slice().sort((a, b) => a - b)
      if (nums.length === 0) return null
      const mid = Math.floor(nums.length / 2)
      return nums.length % 2 === 0 ? (nums[mid - 1]! + nums[mid]!) / 2 : nums[mid]!
    }
    case 'stddev': {
      const nums = toNumbers(values)
      if (nums.length === 0) return null
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length
      const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length
      return Math.sqrt(variance)
    }
    case 'range': {
      // Numbers: Max - Min. Dates: Latest - Earliest as a duration (Obsidian: "the difference
      // between Latest and Earliest"), so it reads `3d`, not a bare number.
      const nums = toNumbers(values)
      if (nums.length > 0) return largest(nums) - smallest(nums)
      const dates = toDates(values)
      if (dates.length === 0) return null
      const times = dates.map((d) => d.getTime())
      return makeDuration(0, largest(times) - smallest(times))
    }
    case 'earliest': {
      const dates = toDates(values)
      if (dates.length === 0) return null
      return new Date(smallest(dates.map((d) => d.getTime())))
    }
    case 'latest': {
      const dates = toDates(values)
      if (dates.length === 0) return null
      return new Date(largest(dates.map((d) => d.getTime())))
    }
    default:
      return null
  }
}

/** Smallest number of a non-empty list (a loop: `Math.min(...xs)` overflows the stack on huge lists). */
function smallest(xs: number[]): number {
  return xs.reduce((a, b) => (b < a ? b : a))
}

/** Largest number of a non-empty list. */
function largest(xs: number[]): number {
  return xs.reduce((a, b) => (b > a ? b : a))
}
