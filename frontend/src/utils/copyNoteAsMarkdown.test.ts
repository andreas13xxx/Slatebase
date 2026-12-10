import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as Toast from '../components/ToastNotification'
import { copyNoteAsMarkdown, resolveNoteMarkdown, isMarkdownNotePath, type CopyableNoteTab } from './copyNoteAsMarkdown'

function tab(overrides: Partial<CopyableNoteTab> = {}): CopyableNoteTab {
  return { filePath: 'Notes/a.md', content: '---\ntitle: A\n---\nBody', editBuffer: null, loading: false, error: null, ...overrides }
}

describe('isMarkdownNotePath', () => {
  it('accepts md and markdown, rejects the rest', () => {
    expect(isMarkdownNotePath('a.md')).toBe(true)
    expect(isMarkdownNotePath('a.MARKDOWN')).toBe(true)
    expect(isMarkdownNotePath('a.canvas')).toBe(false)
    expect(isMarkdownNotePath('__graph__')).toBe(false)
  })
})

describe('resolveNoteMarkdown', () => {
  it('returns the loaded content including the properties', () => {
    expect(resolveNoteMarkdown(tab())).toEqual({ ok: true, markdown: '---\ntitle: A\n---\nBody' })
  })

  it('prefers the unsaved editor buffer', () => {
    expect(resolveNoteMarkdown(tab({ editBuffer: 'unsaved' }))).toEqual({ ok: true, markdown: 'unsaved' })
  })

  it('copies an empty buffer instead of falling back to the saved content', () => {
    expect(resolveNoteMarkdown(tab({ editBuffer: '' }))).toEqual({ ok: true, markdown: '' })
  })

  it('names the reason when there is no note, no Markdown file, a load error or a pending load', () => {
    expect(resolveNoteMarkdown(null)).toMatchObject({ ok: false })
    expect(resolveNoteMarkdown(tab({ filePath: 'x.canvas' }))).toMatchObject({ ok: false })
    const failed = resolveNoteMarkdown(tab({ error: 'HTTP 500' }))
    expect(failed.ok === false && failed.reason).toContain('HTTP 500')
    expect(resolveNoteMarkdown(tab({ loading: true }))).toMatchObject({ ok: false })
  })
})

describe('copyNoteAsMarkdown', () => {
  let toast: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    toast = vi.spyOn(Toast, 'showToast').mockReturnValue('t')
  })

  afterEach(() => {
    toast.mockRestore()
  })

  it('writes the note to the clipboard and confirms', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    await copyNoteAsMarkdown(tab())
    expect(writeText).toHaveBeenCalledWith('---\ntitle: A\n---\nBody')
    expect(toast).toHaveBeenCalledWith('success', expect.any(String))
  })

  it('reports a missing clipboard with the reason', async () => {
    Object.assign(navigator, { clipboard: undefined })
    await copyNoteAsMarkdown(tab())
    expect(toast).toHaveBeenCalledWith('error', expect.stringMatching(/HTTPS|localhost/))
  })

  it('reports a refused clipboard with the browser message', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('NotAllowedError: denied')) } })
    await copyNoteAsMarkdown(tab())
    expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('NotAllowedError: denied'))
  })

  it('reports why nothing was copied when no note is open', async () => {
    const writeText = vi.fn()
    Object.assign(navigator, { clipboard: { writeText } })
    await copyNoteAsMarkdown(null)
    expect(writeText).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('error', expect.any(String))
  })
})
