/**
 * The rows a Bases view shows as a table of texts (header first), for "Copy table" and
 * "Export CSV". Built from the data, not from the rendered DOM, so it works for every view type
 * (table, cards, Kanban, list), includes rows of collapsed groups and never mistakes a summary
 * row for data.
 */

import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'
import { evaluateFormulaColumn, formatFormulaValue, rowContext } from '@slatebase/shared-contracts'
import { columnLabel, effectiveColumns } from './base-edit'

/** One cell as the text the view shows: formulas evaluated, lists joined, a failure as `#ERR`. */
function cellText(doc: BaseDocument, row: BaseRow, col: string, thisRow: BaseRow | undefined): string {
  if (col === 'file.name') return row.fileName
  const formulaKey = col.startsWith('formula.') ? col.slice('formula.'.length) : col
  if (doc.formulas && Object.hasOwn(doc.formulas, formulaKey)) {
    const r = evaluateFormulaColumn(doc, row, formulaKey, thisRow)
    return r.ok ? formatFormulaValue(r.value) : '#ERR'
  }
  try {
    return formatFormulaValue(rowContext(row, doc, thisRow).resolve(col))
  } catch {
    // A formula-backed column that fails reads as the cell does: `#ERR`.
    return '#ERR'
  }
}

/** Header labels plus one text row per base row, in the view's column order. */
export function viewToMatrix(doc: BaseDocument, view: BaseView, rows: BaseRow[], thisRow?: BaseRow): string[][] {
  const configured = effectiveColumns(doc, view)
  const columns = configured.length > 0 ? configured : ['file.name']
  return [
    columns.map((c) => columnLabel(doc, c)),
    ...rows.map((row) => columns.map((c) => cellText(doc, row, c, thisRow))),
  ]
}
