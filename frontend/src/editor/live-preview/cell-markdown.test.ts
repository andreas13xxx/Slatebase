import { describe, it, expect, vi } from 'vitest'
import { renderCellMarkdown } from './cell-markdown'

function render(text: string): { ok: boolean; el: HTMLElement } {
  const el = document.createElement('td')
  const ok = renderCellMarkdown(el, text)
  return { ok, el }
}

/** Renders with a vault context, as a table in a note does. */
function renderWith(text: string, footnoteLabels: string[] = []): { ok: boolean; el: HTMLElement } {
  const el = document.createElement('td')
  const ok = renderCellMarkdown(el, text, { vaultId: 'v1', directoryTree: null, footnoteLabels: new Set(footnoteLabels) })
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

  it('turns <br> into a line break', () => {
    const { el } = render('eins<br>zwei<br/>drei')
    expect(el.querySelectorAll('br')).toHaveLength(2)
    expect(el.textContent).toBe('einszweidrei')
  })

  it('renders inline math into a math span instead of its dollar source', async () => {
    const { el } = render('Fläche $a^2$')
    const math = el.querySelector('.cm-lp-math-inline')
    expect(math).not.toBeNull()
    expect(el.textContent).toBe('Fläche $a^2$')
    // The span is filled once KaTeX has loaded. Wait for that, so the load does not end after the test
    // file and fail on a torn-down environment.
    await vi.waitFor(() => {
      const done = math?.classList.contains('cm-lp-math-rendered') || math?.classList.contains('cm-lp-math-load-failed') || math?.classList.contains('cm-lp-math-error')
      expect(done).toBe(true)
    })
  })

  it('renders an image embed with its size, resolved in the vault', () => {
    const { el } = renderWith('![[bilder/katze.png|120]]')
    const img = el.querySelector('img.cm-lp-embed-img') as HTMLImageElement | null
    expect(img?.getAttribute('src')).toBe('/api/v1/vaults/v1/files?path=bilder%2Fkatze.png&raw=true')
    expect(img?.style.width).toBe('120px')
  })

  it('keeps a note embed as source text', () => {
    const { el } = renderWith('![[Notiz]]')
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toBe('![[Notiz]]')
  })

  it('renders a Markdown image from the vault or an external URL', () => {
    const { el } = renderWith('![a](pic.png) ![b](https://example.com/x.png)')
    const [vaultImg, webImg] = Array.from(el.querySelectorAll('img.cm-lp-image'))
    expect(vaultImg?.getAttribute('src')).toBe('/api/v1/vaults/v1/files?path=pic.png&raw=true')
    expect(webImg?.getAttribute('src')).toBe('https://example.com/x.png')
    expect(webImg?.getAttribute('alt')).toBe('b')
  })

  it('leaves images as source text without a vault context', () => {
    const { el } = render('![[pic.png]]')
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toBe('![[pic.png]]')
  })

  it('raises a footnote reference whose definition exists, and leaves others literal', () => {
    const { el } = renderWith('Text[^1] und [^fehlt]', ['1'])
    expect(el.querySelector('.cm-lp-footnote-ref')?.textContent).toBe('1')
    expect(el.querySelectorAll('.cm-lp-footnote-ref')).toHaveLength(1)
    expect(el.textContent).toBe('Text1 und [^fehlt]')
  })

  it('leaves an opening tag without a closing tag as literal text', () => {
    const { el } = render('<font color="red">offen')
    expect(el.querySelector('span')).toBeNull()
    expect(el.textContent).toContain('<font color="red">')
  })
})
