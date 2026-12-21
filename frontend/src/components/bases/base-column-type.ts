/**
 * The type of a Bases column (formula, number, date, …), inferred from the document and the
 * observed values. One source for the column icon, the type-dependent filter operators and the
 * sort-direction labels.
 */

import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import { rowValueKey } from '@slatebase/shared-contracts'
import { inferCellType } from './base-cell-type'

export type BaseColumnType =
  | 'formula' | 'number' | 'date' | 'checkbox' | 'list' | 'text'
  | 'tags' | 'link' | 'time' | 'file'

/** Known kinds of the `file.*` pseudo-columns. */
const FILE_COLUMN_TYPES: Record<string, BaseColumnType> = {
  'file.name': 'file',
  'file.path': 'file',
  'file.folder': 'file',
  'file.ext': 'text',
  'file.size': 'number',
  'file.ctime': 'time',
  'file.mtime': 'time',
  'file.tags': 'tags',
  'file.links': 'link',
  'file.backlinks': 'link',
  'file.embeds': 'link',
}

/** The type of a column id, from formula membership, file.* kind, or value shape. */
export function columnType(doc: BaseDocument, col: string, rows: BaseRow[]): BaseColumnType {
  if (col.startsWith('formula.') || (doc.formulas && col in doc.formulas)) return 'formula'
  if (col in FILE_COLUMN_TYPES) return FILE_COLUMN_TYPES[col]!
  if (col === 'tags') return 'tags'

  // Observe the column's values across rows: list if any row has multiple, else
  // the inferred scalar type of the first non-empty value seen.
  let scalar: BaseColumnType = 'text'
  let sawValue = false
  for (const row of rows) {
    const raw = row.values[rowValueKey(col)]
    const values = Array.isArray(raw) ? raw.map(String) : raw === undefined || raw === null ? [] : [String(raw)]
    if (values.length > 1) return 'list'
    if (values.length === 0 || values[0] === '') continue
    if (!sawValue) {
      const t = inferCellType(values)
      scalar = t === 'number' ? 'number' : t === 'date' ? 'date' : t === 'checkbox' ? 'checkbox' : 'text'
      sawValue = true
    }
  }
  return scalar
}
