/**
 * Keyboard and selection handling of the Bases table cells, like a spreadsheet: arrow keys move
 * between cells, Home/End jump within a row, Ctrl+Home/End to the first/last cell, Enter or F2
 * edits the focused cell (or opens the note in the first column), Escape leaves an editor.
 * Shift+arrows, Shift+Home/End, Shift+click and dragging the mouse across cells select a rectangle,
 * Ctrl/Cmd+A selects all. Ctrl/Cmd+C copies the cell or the selection as tab-separated text, Delete/Backspace clears
 * the editable cells in it, and pasting text replaces them: one value fills every selected cell,
 * a tab/line-separated block lands cell by cell from the top-left of the selection.
 * Pure DOM logic on the rendered `tbody` (the selection itself is `[row, column]` positions of the
 * data rows), so every view state (groups, collapsed groups, summaries) is handled the same.
 */

import type { ClipboardEvent as ReactClipboardEvent, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'
import { parseCellPaste, type BaseCellType } from './base-cell-type'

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

/** A cell position: `[row, column]` among the data rows and their cells. */
export type CellPos = [number, number]

/** A rectangular selection: the fixed corner and the one that moves. */
export interface CellRange { anchor: CellPos; focus: CellPos }

/** What the handlers need from the table: the edit path and the selection state. */
export interface CellGridContext {
  onEdit?: CellEdit | undefined
  range: CellRange | null
  setRange: (range: CellRange | null) => void
}

function posOf(tbody: HTMLElement, cell: HTMLElement): CellPos | null {
  const row = cell.closest<HTMLTableRowElement>(DATA_ROW)
  if (!row) return null
  return [Array.from(tbody.querySelectorAll(DATA_ROW)).indexOf(row), Array.from(row.querySelectorAll(CELL)).indexOf(cell as HTMLTableCellElement)]
}

/** The cell at exactly (`r`, `c`), or null when outside the grid. */
function cellExact(tbody: HTMLElement, r: number, c: number): HTMLTableCellElement | null {
  const row = tbody.querySelectorAll<HTMLTableRowElement>(DATA_ROW)[r]
  return row?.querySelectorAll<HTMLTableCellElement>(CELL)[c] ?? null
}

function bounds(range: CellRange): { r0: number; r1: number; c0: number; c1: number } {
  return {
    r0: Math.min(range.anchor[0], range.focus[0]), r1: Math.max(range.anchor[0], range.focus[0]),
    c0: Math.min(range.anchor[1], range.focus[1]), c1: Math.max(range.anchor[1], range.focus[1]),
  }
}

/** The cells of `range`, row by row. */
function cellsInRange(tbody: HTMLElement, range: CellRange): HTMLTableCellElement[][] {
  const { r0, r1, c0, c1 } = bounds(range)
  const out: HTMLTableCellElement[][] = []
  for (let r = r0; r <= r1; r++) {
    const line: HTMLTableCellElement[] = []
    for (let c = c0; c <= c1; c++) { const cell = cellExact(tbody, r, c); if (cell) line.push(cell) }
    out.push(line)
  }
  return out
}

/** Marks the selected cells (`data-selected`); a single cell is just the focus, so it is not marked. */
export function markSelection(tbody: HTMLElement, range: CellRange | null): void {
  tbody.querySelectorAll('[data-selected]').forEach((el) => el.removeAttribute('data-selected'))
  if (!range || (range.anchor[0] === range.focus[0] && range.anchor[1] === range.focus[1])) return
  for (const line of cellsInRange(tbody, range)) for (const cell of line) cell.setAttribute('data-selected', 'true')
}

/** The text a cell copies as: its shown text on one line. */
function cellText(cell: HTMLElement): string {
  return (cell.innerText || cell.textContent || '').replace(/[\t\r\n]+/g, ' ').trim()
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

/** Writes a new value list into a property of a note (the table's `onCommitCell`). */
export type CellEdit = (path: string, key: string, values: string[]) => void

/** Where an editable cell writes to: the table marks such cells with these data attributes. */
function editTarget(cell: HTMLElement): { path: string; key: string; type: BaseCellType } | null {
  const { editPath, editKey, editType } = cell.dataset
  return editPath !== undefined && editKey !== undefined && editType !== undefined
    ? { path: editPath, key: editKey, type: editType as BaseCellType }
    : null
}

/**
 * `onPaste` for the table body: text pasted while a cell itself has focus replaces the selected
 * cells (see the file comment). `onReject` gets the number of cells the text did not fit and the
 * type of the first of them, so the caller can say so.
 */
export function handleTableCellPaste(e: ReactClipboardEvent<HTMLElement>, ctx: CellGridContext, onReject: (count: number, type: BaseCellType) => void): void {
  const tbody = e.currentTarget
  const cell = navigableCell(e.target)
  if (!cell || e.target !== cell || !ctx.onEdit) return
  if (!editTarget(cell) && !ctx.range) return
  e.preventDefault()
  const text = e.clipboardData.getData('text/plain').replace(/\r\n/g, '\n').replace(/\n$/, '')
  const grid = text.split('\n').map((line) => line.split('\t'))
  const start: CellPos = ctx.range ? [bounds(ctx.range).r0, bounds(ctx.range).c0] : (posOf(tbody, cell) ?? [0, 0])
  const targets: Array<[HTMLTableCellElement, string]> = []
  if (grid.length === 1 && grid[0]?.length === 1 && ctx.range) {
    // One value fills the whole selection.
    for (const line of cellsInRange(tbody, ctx.range)) for (const c of line) targets.push([c, grid[0][0] ?? ''])
  } else {
    grid.forEach((line, dr) => line.forEach((value, dc) => {
      const c = cellExact(tbody, start[0] + dr, start[1] + dc)
      if (c) targets.push([c, value])
    }))
  }
  let rejected = 0
  let rejectedType: BaseCellType = 'text'
  for (const [c, value] of targets) {
    const target = editTarget(c)
    if (!target) continue
    const values = parseCellPaste(target.type, value)
    if (values === null) { if (rejected === 0) rejectedType = target.type; rejected++; continue }
    ctx.onEdit(target.path, target.key, values)
  }
  if (rejected > 0) onReject(rejected, rejectedType)
}

/** Where a mouse drag across cells started; null while no drag runs. Owned by the table, one per table. */
export interface CellDrag { anchor: CellPos | null }

/** The cell under a pointer event, unless it is a text editor (dragging there selects text, not cells). */
function dragCell(target: EventTarget | null): HTMLTableCellElement | null {
  if (!(target instanceof HTMLElement)) return null
  if (target.matches('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')) return null
  return target.closest<HTMLTableCellElement>(CELL)
}

/**
 * `onPointerDown` for the table body: a primary mouse press on a cell may start a drag selection.
 * Touch and pen are left alone (they scroll the table); Shift+press is the Shift+click path.
 */
export function handleTableCellPointerDown(e: ReactPointerEvent<HTMLElement>, drag: CellDrag): void {
  drag.anchor = null
  if (e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey) return
  const cell = dragCell(e.target)
  if (cell) drag.anchor = posOf(e.currentTarget, cell)
}

/**
 * `onPointerOver` for the table body: while the button is held, moving onto another cell selects
 * the rectangle from the start cell to it, and the browser's own text selection is dropped.
 */
export function handleTableCellPointerOver(e: ReactPointerEvent<HTMLElement>, drag: CellDrag, ctx: CellGridContext): void {
  if (!drag.anchor) return
  if ((e.buttons & 1) === 0) { drag.anchor = null; return }
  const cell = e.target instanceof HTMLElement ? e.target.closest<HTMLTableCellElement>(CELL) : null
  const pos = cell ? posOf(e.currentTarget, cell) : null
  if (!cell || !pos) return
  const same = pos[0] === drag.anchor[0] && pos[1] === drag.anchor[1]
  if (same && !ctx.range) return
  window.getSelection()?.removeAllRanges()
  ctx.setRange({ anchor: drag.anchor, focus: pos })
  // Focus follows the moving corner, so Ctrl+C / Delete act on the selection right after the drag.
  cell.focus({ preventScroll: true })
}

/** `onPointerUp` (and cancel) for the table body: the drag ends, the selection stays. */
export function handleTableCellPointerUp(drag: CellDrag): void {
  drag.anchor = null
}

/** `onClick` for the table body: Shift+click extends the selection to the clicked cell, any other click ends it. */
export function handleTableCellClick(e: ReactMouseEvent<HTMLElement>, ctx: CellGridContext): void {
  const tbody = e.currentTarget
  const cell = e.target instanceof HTMLElement ? e.target.closest<HTMLTableCellElement>(CELL) : null
  if (!cell) return
  const pos = posOf(tbody, cell)
  if (!pos) return
  // A click that ends a drag lands on the common ancestor (a row or the body), not a cell, so it
  // never gets here; a plain click on one cell ends a selection.
  if (!e.shiftKey) { if (ctx.range) ctx.setRange(null); return }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>(CELL) : null
  const anchor = ctx.range?.anchor ?? (active ? posOf(tbody, active) : null) ?? pos
  e.preventDefault()
  ctx.setRange({ anchor, focus: pos })
  cell.focus()
}

/** `onKeyDown` for the table body. Returns after handling; keys it does not own are left alone. */
export function handleTableCellKeyDown(e: ReactKeyboardEvent<HTMLElement>, ctx: CellGridContext): void {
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
  if (!cell || e.altKey) return
  const extending = e.shiftKey
  if (extending && !/^(Arrow(Up|Down|Left|Right)|Home|End)$/.test(e.key)) return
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
    case 'Escape':
      if (ctx.range) { e.preventDefault(); ctx.setRange(null) }
      return
    case 'a': case 'A': {
      if (!ctrl || target !== cell) return
      const last = tbody.querySelectorAll(DATA_ROW).length - 1
      const lastCell = cellAt(tbody, last, Number.MAX_SAFE_INTEGER)
      const end = lastCell ? posOf(tbody, lastCell) : null
      if (!end) return
      e.preventDefault()
      ctx.setRange({ anchor: [0, 0], focus: end })
      return
    }
    case 'Delete': case 'Backspace': {
      if (target !== cell || !ctx.onEdit) return
      const cells = ctx.range ? cellsInRange(tbody, ctx.range).flat() : [cell]
      const edits = cells.map((c) => editTarget(c)).filter((t) => t !== null)
      if (edits.length === 0) return
      e.preventDefault()
      for (const edit of edits) ctx.onEdit(edit.path, edit.key, [])
      return
    }
    case 'c': case 'C':
      if (ctrl && target === cell) {
        e.preventDefault()
        const text = ctx.range
          ? cellsInRange(tbody, ctx.range).map((line) => line.map(cellText).join('\t')).join('\n')
          : cellText(cell)
        void navigator.clipboard?.writeText(text)
      }
      return
    default: return
  }
  e.preventDefault()
  if (!next) return
  const nextPos = posOf(tbody, next)
  if (extending && nextPos) ctx.setRange({ anchor: ctx.range?.anchor ?? [rowIndex, colIndex], focus: nextPos })
  else if (ctx.range) ctx.setRange(null)
  next.focus()
}
