import { describe, it, expect } from 'vitest'
import { renderCellMarkdown } from './cell-markdown'

function render(text: string): { ok: boolean; el: HTMLElement } {
  const el = document.createElement('td')
  const ok = renderCellMarkdown(el, text)
  return { ok, el }
}

describe('renderCellMarkdown', () => {
  it('renders a Markdown link as a cm-lp-link carrying its url', () => {
    const { ok, el } = render('[Excalidraw](https://github.com/zsviczian/obsidian-excalidraw-plugin)')
    expect(ok).toBe(true)
    const link = el.querySelector('.cm-lp-link')
    expect(link?.textContent).toBe('Excalidraw')
    expect(link?.getAttribute('data-url')).toBe('https://github.com/zsviczian/obsidian-excalidraw-plugin')
    expect(el.textContent).not.toContain('](')
  })

  it('renders bold, italic, strikethrough and inline code', () => {
    const { el } = render('**a** *b* ~~c~~ `d`')
    expect(el.querySelector('strong')?.textContent).toBe('a')
    expect(el.querySelector('em')?.textContent).toBe('b')
    expect(el.querySelector('del')?.textContent).toBe('c')
    expect(el.querySelector('code.cm-lp-inline-code')?.textContent).toBe('d')
  })

  it('renders wikilinks, with heading and alias', () => {
    const { el } = render('[[Note#Head|Shown]]')
    const link = el.querySelector('.cm-lp-wikilink')
    expect(link?.textContent).toBe('Shown')
    expect(link?.getAttribute('data-target')).toBe('Note#Head')
  })

  it('keeps an escaped-pipe alias intact inside a table cell', () => {
    const { el } = render('[[Target\\|Alias]]')
    const link = el.querySelector('.cm-lp-wikilink')
    expect(link?.textContent).toBe('Alias')
    expect(link?.getAttribute('data-target')).toBe('Target')
  })

  it('renders highlights and tags', () => {
    const { el } = render('==marked== #tag')
    expect(el.querySelector('mark.cm-lp-highlight')?.textContent).toBe('marked')
    expect(el.querySelector('.cm-lp-tag')?.textContent).toBe('#tag')
  })

  it('shows unsupported inline syntax as its source text', () => {
    const { el } = render('![[image.png]]')
    expect(el.textContent).toBe('![[image.png]]')
  })

  it('does not run scripts or create elements from raw html', () => {
    const { el } = render('<script>alert(1)</script>')
    expect(el.querySelector('script')).toBeNull()
  })

  it('declines block-level text so the caller can fall back', () => {
    const { ok, el } = render('# not a heading')
    expect(ok).toBe(false)
    expect(el.childNodes.length).toBe(0)
  })

  it('accepts an empty cell', () => {
    expect(render('').ok).toBe(true)
  })
})
