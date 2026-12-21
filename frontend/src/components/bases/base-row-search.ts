/**
 * Client-side quick-search for Bases rows: keeps the rows whose file name or a value of a
 * displayed property contains the query (Obsidian searches the displayed properties; case- and
 * accent-insensitive). Without the column list every value of the row counts. Purely visual —
 * it narrows the already-fetched rows, it does not touch the backend query or
 * the `.base` filters. Kept pure (no React) so it is unit-testable.
 */

import type { BaseRow } from '@slatebase/shared-contracts'
import { rowValueKey } from '@slatebase/shared-contracts'
import { foldForSearch, foldQuery } from '../../utils/searchFold'

/** One row's searchable text: its file name plus the values of `columns` (all values without it). */
function rowText(row: BaseRow, columns?: readonly string[]): string {
  const parts: string[] = [row.fileName]
  const values = columns ? columns.map((c) => row.values[rowValueKey(c)]) : Object.values(row.values)
  for (const value of values) {
    if (Array.isArray(value)) for (const v of value) parts.push(String(v))
    else if (value !== undefined && value !== null) parts.push(String(value))
  }
  return foldForSearch(parts.join('\n')).text
}

/** Rows matching `query` (trimmed, case- and accent-insensitive substring); all rows when empty. */
export function filterRowsByText(rows: BaseRow[], query: string, columns?: readonly string[]): BaseRow[] {
  const q = foldQuery(query.trim())
  if (q === '') return rows
  return rows.filter((row) => rowText(row, columns).includes(q))
}
