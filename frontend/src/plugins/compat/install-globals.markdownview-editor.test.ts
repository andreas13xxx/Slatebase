import { describe, it, expect } from 'vitest'
import { installObsidianGlobals } from './install-globals'

installObsidianGlobals()
type Ctor = new (...a: unknown[]) => { editor: { cm: unknown } | null }
const MarkdownView = (window.obsidian as unknown as Record<string, Ctor>)['MarkdownView']!

describe('MarkdownView.editor', () => {
  it('is never null, also when no editor is active (Obsidian: every view owns one)', () => {
    const view = new MarkdownView({ app: { workspace: { activeEditor: null } } })
    expect(view.editor).not.toBeNull()
    expect(view.editor?.cm).toBeNull()
  })

  it('returns the same editor on every read', () => {
    const view = new MarkdownView({ app: { workspace: { activeEditor: null } } })
    expect(view.editor).toBe(view.editor)
  })

  it('uses the active editor when there is one', () => {
    const active = { cm: {} }
    const view = new MarkdownView({ app: { workspace: { activeEditor: { editor: active } } } })
    expect(view.editor).toBe(active)
  })
})
