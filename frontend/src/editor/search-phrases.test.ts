import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { openSearchPanel, search } from '@codemirror/search'
import { CM_SEARCH_PHRASE_KEYS, cmSearchPhrases } from './search-phrases'
import { createSlatebaseTheme } from './theme'

describe('CodeMirror search panel phrases', () => {
  it('covers every phrase @codemirror/search asks for (drift guard on package updates)', () => {
    const require = createRequire(import.meta.url)
    const source = readFileSync(require.resolve('@codemirror/search'), 'utf-8')
    const used = new Set(
      [...source.matchAll(/phrase\((?:view,\s*)?"([^"]+)"/g)].map((m) => m[1]),
    )
    expect(used.size).toBeGreaterThan(0)
    for (const phrase of used) expect(CM_SEARCH_PHRASE_KEYS).toContain(phrase)
  })

  it('renders the panel in German instead of CM\'s English labels', () => {
    const view = new EditorView({
      state: EditorState.create({ doc: 'abc', extensions: [search(), cmSearchPhrases()] }),
      parent: document.body,
    })
    openSearchPanel(view)
    const panel = view.dom.querySelector('.cm-search')
    expect(panel?.textContent).toContain('Groß/Klein')
    expect(panel?.textContent).toContain('Alle ersetzen')
    expect(panel?.textContent).not.toContain('match case')
    view.destroy()
  })
})

describe('CodeMirror panel buttons', () => {
  it('switch off CM\'s gradient background-image, which would paint over the token colour', () => {
    const view = new EditorView({
      state: EditorState.create({ doc: '', extensions: [createSlatebaseTheme()] }),
      parent: document.body,
    })
    const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n')
    expect(css).toMatch(/\.cm-panels button[^{]*\{[^}]*background-image:\s*none/)
    view.destroy()
  })
})
