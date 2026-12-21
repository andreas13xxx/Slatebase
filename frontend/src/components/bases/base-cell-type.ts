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

/**
 * The value list a pasted text becomes in a cell of `type`, or `null` when the text does not fit
 * the type (`abc` into a number cell). Empty text clears the cell (`[]`). Text collapses
 * line breaks to spaces; a list splits on line breaks and commas.
 */
export function parseCellPaste(type: BaseCellType, text: string): string[] | null {
  const trimmed = text.trim()
  if (trimmed === '') return []
  switch (type) {
    case 'list':
      return trimmed.split(/[\n,]/).map((v) => v.trim()).filter((v) => v !== '')
    case 'number':
      return NUMBER_RE.test(trimmed) ? [trimmed] : null
    case 'checkbox':
      return BOOLEAN_RE.test(trimmed) ? [trimmed.toLowerCase()] : null
    case 'date':
      return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(trimmed) ? [trimmed] : null
    default:
      return [trimmed.replace(/\s*\n\s*/g, ' ')]
  }
}
