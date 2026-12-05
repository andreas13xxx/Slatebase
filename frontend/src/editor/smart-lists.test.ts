import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { indentListItem, outdentListItem, moveListItemUp, moveListItemDown } from './smart-lists'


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

  it('does not move past the end of the list level', () => {
    expect(run(moveListItemDown, '- a\n\t- a1|\n- b').text).toBe('- a\n\t- a1\n- b')
  })

  it('falls back to line move outside lists', () => {
    expect(run(moveListItemDown, 'x|\ny').text).toBe('y\nx')
  })
})
