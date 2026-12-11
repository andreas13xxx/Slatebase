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

  it('renders an allowlisted <font color> pair as a coloured span without the tags', () => {
    const { ok, el } = render('<font color="#2DC26B">Nein</font>')
    expect(ok).toBe(true)
    const span = el.querySelector('span')
    expect(span?.textContent).toBe('Nein')
    expect(span?.style.color).toBe('rgb(45, 194, 107)')
    expect(el.textContent).toBe('Nein')
  })

  it('keeps inline Markdown inside an inline HTML pair', () => {
    const { el } = render('vor <u>**fett**</u> nach')
    expect(el.querySelector('span strong')?.textContent).toBe('fett')
    expect(el.textContent).toBe('vor fett nach')
  })

  it('leaves a tag that is not allowlisted as literal text', () => {
    const { el } = render('a <blink>x</blink> b')
    expect(el.querySelector('blink, span')).toBeNull()
    expect(el.textContent).toBe('a <blink>x</blink> b')
  })

  it('leaves an opening tag without a closing tag as literal text', () => {
    const { el } = render('<font color="red">offen')
    expect(el.querySelector('span')).toBeNull()
    expect(el.textContent).toContain('<font color="red">')
  })
})
