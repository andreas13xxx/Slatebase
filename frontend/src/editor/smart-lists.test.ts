import { describe, it, expect } from 'vitest'
import { EditorSelection, EditorState } from '@codemirror/state'
import { markdown, insertNewlineContinueMarkup } from '@codemirror/lang-markdown'
import { EditorView } from '@codemirror/view'
import { history, undo } from '@codemirror/commands'
import { indentUnit } from '@codemirror/language'
import { indentListItem, outdentListItem, moveListItemUp, moveListItemDown, smartListsEnabled } from './smart-lists'


function run(cmd: (v: EditorView) => boolean, doc: string, marker = '|'): { text: string; head: number } {
  const head = doc.indexOf(marker)
  const text = doc.replace(marker, '')
  const view = new EditorView({ state: EditorState.create({ doc: text, selection: { anchor: head } }) })
  cmd(view)
  const out = { text: view.state.doc.toString(), head: view.state.selection.main.head }
  view.destroy()
  return out
}

describe('smart lists', () => {
  it('indent takes children along', () => {
    const r = run(indentListItem, '- a\n- b|\n  - c\n- d')
    expect(r.text).toBe('- a\n  - b\n    - c\n- d')
  })

  it('indents the first item together with its children', () => {
    expect(run(indentListItem, '- a|\n  - b').text).toBe('  - a\n    - b')
  })

  it('does not indent deeper than one level below the previous item', () => {
    const r = run(indentListItem, '- a\n  - b\n    - c|')
    expect(r.text).toBe('- a\n  - b\n    - c')
  })

  it('outdent takes children along', () => {
    const r = run(outdentListItem, '- a\n\t- b|\n\t\t- c\n- d')
    expect(r.text).toBe('- a\n- b\n\t- c\n- d')
  })

  it('moves an item with its children below the next sibling', () => {
    const r = run(moveListItemDown, '- a|\n\t- a1\n- b\n\t- b1\n- c')
    expect(r.text).toBe('- b\n\t- b1\n- a\n\t- a1\n- c')
    expect(r.head).toBe('- b\n\t- b1\n- a'.length)
  })

  it('moves an item with its children above the previous sibling', () => {
    const r = run(moveListItemUp, '- a\n\t- a1\n- b|\n\t- b1')
    expect(r.text).toBe('- b\n\t- b1\n- a\n\t- a1')
    expect(r.head).toBe(3)
  })

  it('at the end of a level the key falls back to a plain line move', () => {
    expect(run(moveListItemDown, '- a\n\t- a1|\n- b').text).toBe('- a\n- b\n\t- a1')
  })

  it('falls back to line move outside lists', () => {
    expect(run(moveListItemDown, 'x|\ny').text).toBe('y\nx')
  })

  it('outdent on an unindented item does nothing, children stay', () => {
    expect(run(outdentListItem, '- a|\n  - b').text).toBe('- a\n  - b')
  })

  it('with several cursors falls back to the old behaviour', () => {
    const view = new EditorView({ state: EditorState.create({ doc: '- a\n  - a1\n- b', selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(12)]), extensions: [EditorState.allowMultipleSelections.of(true)] }) })
    indentListItem(view)
    expect(view.state.doc.toString()).toBe('  - a\n  - a1\n  - b')
    view.destroy()
  })

  it('does not treat list-like lines in a code fence as a list', () => {
    expect(run(indentListItem, '```\n- a|\n  - b\n```').text).toBe('```\n  - a\n  - b\n```')
  })

  it('still treats a list after a closed fence as a list', () => {
    expect(run(indentListItem, '```\nx\n```\n- a|\n  - b').text).toBe('```\nx\n```\n  - a\n    - b')
  })

  it('alt-down at the end of the level falls back to a plain line move', () => {
    expect(run(moveListItemDown, '- a\n- b|\ntext').text).toBe('- a\ntext\n- b')
    expect(run(moveListItemDown, '- a|').text).toBe('- a')
  })

  it('alt-up without a previous sibling falls back to a plain line move', () => {
    expect(run(moveListItemUp, 'text\n- a|\n- b').text).toBe('- a\ntext\n- b')
  })

  it('does nothing smart when smartListsEnabled is false', () => {
    const doc = '- a|\n  - b'
    const state = EditorState.create({ doc: doc.replace('|', ''), selection: { anchor: 3 }, extensions: [smartListsEnabled.of(false)] })
    const view = new EditorView({ state })
    indentListItem(view)
    expect(view.state.doc.toString()).toBe('  - a\n  - b')
    view.destroy()
    const v2 = new EditorView({ state: EditorState.create({ doc: '- a\n- b\n  - c', selection: { anchor: 7 }, extensions: [smartListsEnabled.of(false)] }) })
    moveListItemUp(v2)
    expect(v2.state.doc.toString()).toBe('- b\n- a\n  - c')
    v2.destroy()
  })

  it('undo restores the original in one step', () => {
    const view = new EditorView({ state: EditorState.create({ doc: '- a\n- b\n  - c', selection: { anchor: 7 }, extensions: [history()] }) })
    indentListItem(view)
    expect(view.state.doc.toString()).toBe('- a\n  - b\n    - c')
    undo(view)
    expect(view.state.doc.toString()).toBe('- a\n- b\n  - c')
    view.destroy()
  })

  it('keeps the cursor on the same text when indenting', () => {
    const r = run(indentListItem, '- a\n- bb|b\n  - c')
    expect(r.head).toBe('- a\n  - bb'.length)
  })

  it('uses the indent unit (spaces, two-space and tab)', () => {
    const view = new EditorView({ state: EditorState.create({ doc: '- a|\n  - b'.replace('|', ''), selection: { anchor: 3 }, extensions: [indentUnit.of('    ')] }) })
    indentListItem(view)
    expect(view.state.doc.toString()).toBe('    - a\n      - b')
    view.destroy()
  })

  it('handles ordered lists and task items', () => {
    expect(run(indentListItem, '1. a\n2. b|\n   - c').text).toBe('1. a\n  2. b\n     - c')
    expect(run(moveListItemUp, '- [ ] a\n- [x] b|\n  - c').text).toBe('- [x] b\n  - c\n- [ ] a')
  })

  it('Enter on an item with children (markdown default) is unaffected: new empty item below the parent', () => {
    const doc = '- a\n  - b'
    const view = new EditorView({ state: EditorState.create({ doc, selection: { anchor: 3 }, extensions: [markdown()] }) })
    insertNewlineContinueMarkup(view)
    expect(view.state.doc.toString()).toBe('- a\n- \n  - b')
    view.destroy()
  })
})
