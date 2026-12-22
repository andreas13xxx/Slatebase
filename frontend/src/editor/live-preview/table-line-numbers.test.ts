import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { lineNumberMarkers } from '@codemirror/view'
import { ensureSyntaxTree } from '@codemirror/language'
import { tableLineNumbers } from './table-line-numbers'

function markerLines(doc: string): number[] {
  const state = EditorState.create({
    doc,
    extensions: [markdown({ extensions: GFM }), tableLineNumbers()],
  })
  ensureSyntaxTree(state, state.doc.length, 5000)
  const lines: number[] = []
  for (const set of state.facet(lineNumberMarkers)) {
    const cursor = set.iter()
    while (cursor.value) {
      lines.push(state.doc.lineAt(cursor.from).number)
      cursor.next()
    }
  }
  return lines
}

describe('tableLineNumbers', () => {
  it('puts one marker on the first line of each table', () => {
    const doc = 'text\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nmore\n\n| c |\n|---|\n| 3 |\n'
    expect(markerLines(doc)).toEqual([3, 9])
  })

  it('adds no marker without a table', () => {
    expect(markerLines('just\nsome\ntext\n')).toEqual([])
  })
})
