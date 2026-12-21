/**
 * Cell-type inference for Bases table cells — kept out of the component files
 * so each of those only exports components (react-refresh constraint).
 */

import { typedScalar } from '@slatebase/shared-contracts'

/** Inferred editing type for a property cell. */
export type BaseCellType = 'text' | 'number' | 'checkbox' | 'date' | 'list'

const BOOLEAN_RE = /^(true|false)$/i
const NUMBER_RE = /^-?\d+(\.\d+)?$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/

/** Infers a cell editing type from a property's raw string values. */
export function inferCellType(values: string[]): BaseCellType {
  if (values.length > 1) return 'list'
  const first = values[0]
  if (first === undefined) return 'text'
  if (BOOLEAN_RE.test(first)) return 'checkbox'
  if (NUMBER_RE.test(first)) return 'number'
  if (DATE_RE.test(first)) return 'date'
  return 'text'
}

/**
 * The YAML value to write for an edited cell. The table edits text, but the note may hold a number
 * or a boolean: `count: 3` must stay a number and `done: true` a boolean, not become `"3"`/`"true"`.
 * The value keeps the type the property had in this note; a property the note did not have yet is
 * typed the way the engine reads index text back (`typedScalar`: `true`/`false`, plain numbers).
 */
export function typedLike(original: unknown, text: string): unknown {
  if (typeof original === 'number') {
    const n = Number(text)
    return text.trim() !== '' && Number.isFinite(n) ? n : text
  }
  if (typeof original === 'boolean') {
    if (/^true$/i.test(text)) return true
    if (/^false$/i.test(text)) return false
    return text
  }
  if (original === undefined || original === null) return typedScalar(text)
  return text
}
