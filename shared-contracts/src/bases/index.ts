/**
 * Bases module barrel export.
 * Types, parser, serializer and expression engine for Obsidian-compatible
 * `.base` files — pure logic shared by the frontend and the backend.
 */

export type {
  BaseFilterNode,
  BaseFilterAnd,
  BaseFilterOr,
  BaseFilterNot,
  BaseFormulas,
  BaseColumnMeta,
  BaseProperties,
  BaseSortDirection,
  BaseSortClause,
  BaseGroupBy,
  BaseSummaries,
  BaseGroupValue,
  BaseView,
  BaseDocument,
  BaseRow,
  BaseValidationError,
  BaseParseResult,
  BaseQuerySortWire,
  BaseQuerySpecWire,
  BaseQueryRowWire,
  BaseQueryResultWire,
} from './types.js'

export { BUILT_IN_VIEW_TYPES, LINK_FIELDS } from './types.js'
export { parseBase } from './parser.js'
export { serializeBase } from './serializer.js'
export { buildQuerySpec, rowContext, filterRows, evaluateFormulaColumn, wireRowToBaseRow, buildHostQuerySpec, rowValueKey } from './base-eval.js'
export type { FilterError } from './base-eval.js'
export { sortRowsByFormula } from './formula-sort.js'
export { computeSummaries } from './summaries.js'
export type { ColumnSummary, ComputedSummaries } from './summaries.js'
export { buildPrefilterNode, buildCombinedPrefilter } from './prefilter.js'
export type { PrefilterNode, PrefilterCondition, PrefilterAnd, PrefilterOr } from './prefilter.js'
export { formulaSyntaxError } from './formula/parser.js'
export { evaluateFormula, evaluateCondition, checkCondition, formatFormulaValue, collectExpressionRefs } from './formula/evaluator.js'
export type { FormulaContext, FormulaResult } from './formula/evaluator.js'
export { typedScalar, isLink, isDuration, isHtml, isIcon, isImage, durationMs, parseDuration, addDuration, makeDuration, setRegexFactory, UnsupportedRegexError } from './formula/functions.js'
export type { RegexFactory } from './formula/functions.js'
export { hasNestedQuantifier } from './formula/regex-safety.js'
export type { FormulaValue, ObjectValue, LinkValue, DurationValue, HtmlValue, IconValue, ImageValue } from './formula/functions.js'
