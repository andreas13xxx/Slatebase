import { indentLess, indentMore, moveLineDown, moveLineUp } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { EditorSelection, Facet, type ChangeSpec, type EditorState, type Line, type StateCommand } from '@codemirror/state'

/**
 * Smart lists (Obsidian 1.15): indenting, outdenting and moving a list item
 * takes its child items (more deeply indented lines below it) along.
 * Anything that is not a plain cursor on a list line falls back to the CodeMirror default:
 * several cursors, a selection (shortcut: a multi-line selection keeps the old behaviour, so the
 * children of its last line do not follow; upgrade when selections should be smart too),
 * list-like lines inside a ``` / ~~~ fence, and everything when `smartListsEnabled` is false.
 */

/** Switch for the logic in this file; `editorPrefsExtension` feeds it from the `smartIndentList` setting. */
export const smartListsEnabled = Facet.define<boolean, boolean>({
  combine: (values) => (values.length ? values[values.length - 1]! : true),
})

const FENCE = /^[ \t]*(?:`{3,}|~{3,})/

function insideFence(state: EditorState, lineNo: number): boolean {
  let open = false
  for (let n = 1; n < lineNo; n++) if (FENCE.test(state.doc.line(n).text)) open = !open
  return open
}

const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/

function isListLine(line: Line): boolean {
  return LIST_ITEM.test(line.text)
}

function columns(state: EditorState, text: string): number {
  const tab = state.tabSize
  let col = 0
  for (const ch of text) {
    if (ch === ' ') col++
    else if (ch === '\t') col += tab - (col % tab)
    else break
  }
  return col
}

/** Last line number of the item starting at `startNo`: the item itself plus all deeper, non-blank lines below. */
function blockEnd(state: EditorState, startNo: number): number {
  const indent = columns(state, state.doc.line(startNo).text)
  let end = startNo
  for (let n = startNo + 1; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text
    if (text.trim() === '' || columns(state, text) <= indent) break
    end = n
  }
  return end
}

/** The item the cursor is on, as a cursor-only list context; null when the command should fall back. */
function itemAtCursor(state: EditorState): { first: number; last: number } | null {
  if (!state.facet(smartListsEnabled) || state.selection.ranges.length > 1) return null
  const sel = state.selection.main
  if (!sel.empty) return null
  const line = state.doc.lineAt(sel.head)
  if (!isListLine(line) || insideFence(state, line.number)) return null
  return { first: line.number, last: blockEnd(state, line.number) }
}

function shiftBlock(state: EditorState, first: number, last: number, dir: 1 | -1): ChangeSpec[] {
  const unit = state.facet(indentUnit)
  const changes: ChangeSpec[] = []
  for (let n = first; n <= last; n++) {
    const line = state.doc.line(n)
    if (line.text.trim() === '') continue
    if (dir === 1) {
      changes.push({ from: line.from, insert: unit })
    } else {
      const ws = /^[ \t]*/.exec(line.text)![0]
      const remove = ws.startsWith('\t') ? 1 : Math.min(ws.length, unit.length)
      if (remove > 0) changes.push({ from: line.from, to: line.from + remove })
    }
  }
  return changes
}

export const indentListItem: StateCommand = ({ state, dispatch }) => {
  const item = itemAtCursor(state)
  if (!item) return indentMore({ state, dispatch })
  // Already one level below the previous item: do not indent deeper (Obsidian 1.15.1).
  const prev = item.first > 1 ? state.doc.line(item.first - 1) : null
  if (prev && isListLine(prev) && columns(state, prev.text) < columns(state, state.doc.line(item.first).text)) return true
  dispatch(state.update({ changes: shiftBlock(state, item.first, item.last, 1), userEvent: 'input.indent' }))
  return true
}

export const outdentListItem: StateCommand = ({ state, dispatch }) => {
  const item = itemAtCursor(state)
  if (!item) return indentLess({ state, dispatch })
  // An item without indentation cannot go further left, and neither may its children.
  if (columns(state, state.doc.line(item.first).text) === 0) return true
  const changes = shiftBlock(state, item.first, item.last, -1)
  if (changes.length === 0) return true
  dispatch(state.update({ changes, userEvent: 'delete.dedent' }))
  return true
}

function moveListItem(dir: 1 | -1): StateCommand {
  const fallback = dir === 1 ? moveLineDown : moveLineUp
  return ({ state, dispatch }) => {
    const item = itemAtCursor(state)
    if (!item) return fallback({ state, dispatch })
    const here = columns(state, state.doc.line(item.first).text)
    let sibFirst: number
    let sibLast: number
    if (dir === 1) {
      sibFirst = item.last + 1
      if (sibFirst > state.doc.lines) return fallback({ state, dispatch })
      const l = state.doc.line(sibFirst)
      if (!isListLine(l) || columns(state, l.text) !== here) return fallback({ state, dispatch })
      sibLast = blockEnd(state, sibFirst)
    } else {
      sibFirst = 0
      for (let n = item.first - 1; n >= 1; n--) {
        const l = state.doc.line(n)
        if (l.text.trim() === '') break
        const c = columns(state, l.text)
        if (isListLine(l) && c === here) { sibFirst = n; break }
        if (c < here) break
      }
      if (!sibFirst) return fallback({ state, dispatch })
      sibLast = item.first - 1
    }
    const [aFirst, aLast, bFirst, bLast] = dir === 1
      ? [item.first, item.last, sibFirst, sibLast]
      : [sibFirst, sibLast, item.first, item.last]
    const aFrom = state.doc.line(aFirst).from
    const aTo = state.doc.line(aLast).to
    const bFrom = state.doc.line(bFirst).from
    const bTo = state.doc.line(bLast).to
    const textA = state.doc.sliceString(aFrom, aTo)
    const textB = state.doc.sliceString(bFrom, bTo)
    // Blocks are adjacent lines, so exactly one "\n" separates them.
    const head = state.selection.main.head
    const offset = head - state.doc.line(item.first).from
    const newHead = dir === 1
      ? aFrom + textB.length + 1 + offset
      : aFrom + offset
    dispatch(state.update({
      changes: { from: aFrom, to: bTo, insert: `${textB}\n${textA}` },
      selection: EditorSelection.cursor(newHead),
      scrollIntoView: true,
      userEvent: 'move.line',
    }))
    return true
  }
}

export const moveListItemUp = moveListItem(-1)
export const moveListItemDown = moveListItem(1)
