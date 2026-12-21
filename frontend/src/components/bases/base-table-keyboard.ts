/**
 * Keyboard navigation of the Bases table cells, like a spreadsheet: arrow keys move between
 * cells, Home/End jump within a row, Ctrl+Home/End to the first/last cell, Enter or F2 edits the
 * focused cell (or opens the note in the first column), Escape leaves an editor, Ctrl/Cmd+C copies
 * the cell's text. Pure DOM logic on the rendered `tbody`, so every view state (groups,
 * collapsed groups, summaries) is handled the same: only data rows count.
 */

import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

const CELL = 'td.bases-table__cell'
const DATA_ROW = 'tr.bases-table__row'

/** Controls inside a cell that have no caret of their own, so the arrow keys still navigate. */
function isCaretless(target: HTMLElement): boolean {
  return target.matches('.bases-table__link') || (target instanceof HTMLInputElement && target.type === 'checkbox')
}

/** The cell a key event belongs to, when focus sits on the cell itself or a caret-less control in it. */
function navigableCell(target: EventTarget | null): HTMLTableCellElement | null {
  if (!(target instanceof HTMLElement)) return null
  const cell = target.closest<HTMLTableCellElement>(CELL)
  if (!cell) return null
  return target === cell || isCaretless(target) ? cell : null
}

/** The cell at (`rowIndex`, `colIndex`) of `tbody`, clamped to the grid; null for an empty table. */
function cellAt(tbody: HTMLElement, rowIndex: number, colIndex: number): HTMLTableCellElement | null {
  const rows = Array.from(tbody.querySelectorAll<HTMLTableRowElement>(DATA_ROW))
  const row = rows[Math.min(Math.max(rowIndex, 0), rows.length - 1)]
  if (!row) return null
  const cells = Array.from(row.querySelectorAll<HTMLTableCellElement>(CELL))
  return cells[Math.min(Math.max(colIndex, 0), cells.length - 1)] ?? null
}

/** The first thing in a cell that can be operated: an editor, a checkbox or the note link. */
function editableIn(cell: HTMLElement): HTMLElement | null {
  return cell.querySelector<HTMLElement>('input, textarea, select, button')
}

/** Starts editing the focused cell: toggles a checkbox, opens the note link, else focuses the editor. */
function activate(cell: HTMLElement): void {
  const control = editableIn(cell)
  if (!control) return
  if (control instanceof HTMLButtonElement || (control instanceof HTMLInputElement && control.type === 'checkbox')) {
    control.click()
    return
  }
  control.focus()
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) control.select()
}

/** `onKeyDown` for the table body. Returns after handling; keys it does not own are left alone. */
export function handleTableCellKeyDown(e: ReactKeyboardEvent<HTMLElement>): void {
  const tbody = e.currentTarget
  const target = e.target
  // Inside an editor only Escape is ours: it hands focus back to the cell (the blur commits).
  if (target instanceof HTMLElement && !navigableCell(target)) {
    if (e.key === 'Escape') {
      const cell = target.closest<HTMLElement>(CELL)
      if (cell && target !== cell) { e.preventDefault(); cell.focus() }
    }
    return
  }
  const cell = navigableCell(target)
  if (!cell || e.altKey || e.shiftKey) return
  const row = cell.closest<HTMLTableRowElement>(DATA_ROW)
  if (!row) return
  const rowIndex = Array.from(tbody.querySelectorAll(DATA_ROW)).indexOf(row)
  const colIndex = Array.from(row.querySelectorAll(CELL)).indexOf(cell)
  const ctrl = e.ctrlKey || e.metaKey

  let next: HTMLTableCellElement | null | undefined
  switch (e.key) {
    case 'ArrowDown': next = cellAt(tbody, rowIndex + 1, colIndex); break
    case 'ArrowUp': next = cellAt(tbody, rowIndex - 1, colIndex); break
    case 'ArrowRight': next = cellAt(tbody, rowIndex, colIndex + 1); break
    case 'ArrowLeft': next = cellAt(tbody, rowIndex, colIndex - 1); break
    case 'Home': next = ctrl ? cellAt(tbody, 0, 0) : cellAt(tbody, rowIndex, 0); break
    case 'End': next = ctrl ? cellAt(tbody, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER) : cellAt(tbody, rowIndex, Number.MAX_SAFE_INTEGER); break
    case 'Enter': case 'F2':
      if (target === cell) { e.preventDefault(); activate(cell) }
      return
    case 'c': case 'C':
      if (ctrl && target === cell) {
        e.preventDefault()
        void navigator.clipboard?.writeText(cell.innerText || cell.textContent || '')
      }
      return
    default: return
  }
  e.preventDefault()
  if (next) next.focus()
}
