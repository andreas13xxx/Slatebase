import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { markdown } from '@codemirror/lang-markdown'
import { listMarkerClasses } from './list-marker-classes'

describe('listMarkerClasses', () => {
  it('puts cm-formatting-list on every list marker', () => {
    const parent = document.createElement('div')
    document.body.appendChild(parent)
    const view = new EditorView({
      state: EditorState.create({ doc: '- a\n  - b\n1. c\n', extensions: [markdown(), listMarkerClasses()] }),
      parent,
    })
    expect(view.dom.querySelectorAll('.cm-formatting-list').length).toBe(3)
    view.destroy()
    parent.remove()
  })
})
