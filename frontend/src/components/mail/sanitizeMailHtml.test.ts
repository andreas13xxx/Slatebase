import { describe, it, expect } from 'vitest'
import { buildMailFrameDocument, sanitizeMailHtml } from './sanitizeMailHtml'

describe('sanitizeMailHtml', () => {
  it('removes scripts, event handlers and dangerous elements', () => {
    const { html } = sanitizeMailHtml(
      '<p onclick="x()">Hi</p><script>alert(1)</script><iframe src="https://e.invalid"></iframe><form action="https://e.invalid"><input></form><object data="x"></object><svg onload="x()"></svg>',
      false,
    )
    expect(html).toContain('<p>Hi</p>')
    expect(html).not.toMatch(/script|onclick|iframe|form|input|object|svg|onload/i)
  })

  it('drops javascript: and data: links but keeps http(s) and mailto, always with a safe rel', () => {
    const { html } = sanitizeMailHtml(
      '<a href="javascript:alert(1)">a</a><a href="data:text/html,x">b</a><a href="https://ok.invalid/x">c</a><a href="mailto:x@ok.invalid">d</a><a href="  JaVaScRiPt:alert(1)">e</a>',
      false,
    )
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const hrefs = [...doc.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toEqual([null, null, 'https://ok.invalid/x', 'mailto:x@ok.invalid', null])
    for (const a of doc.querySelectorAll('a')) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer')
      expect(a.getAttribute('target')).toBe('_blank')
    }
  })

  it('blocks remote images by default and counts them, but keeps inline images', () => {
    const input = '<img src="https://track.invalid/p.gif"><img src="http://track.invalid/q.gif"><img src="data:image/png;base64,AAAA">'
    const result = sanitizeMailHtml(input, false)
    const imgs = [...new DOMParser().parseFromString(result.html, 'text/html').querySelectorAll('img')]
    expect(imgs.map((i) => i.hasAttribute('src'))).toEqual([false, false, true])
    expect(result.blockedImages).toBe(2)
  })

  it('keeps https images only when the reader opted in, never http', () => {
    const result = sanitizeMailHtml('<img src="https://ok.invalid/a.png"><img src="http://plain.invalid/b.png">', true)
    const imgs = [...new DOMParser().parseFromString(result.html, 'text/html').querySelectorAll('img')]
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual(['https://ok.invalid/a.png', null])
  })

  it('removes style attributes and style elements (url() is an image channel)', () => {
    const { html } = sanitizeMailHtml('<style>p{background:url(https://t.invalid/x)}</style><p style="background:url(https://t.invalid/y)">x</p><td background="https://t.invalid/z">y</td>', false)
    expect(html).not.toMatch(/style|url\(|background/i)
  })

  it('does not leak blocked-image counts between calls', () => {
    sanitizeMailHtml('<img src="https://track.invalid/p.gif">', false)
    expect(sanitizeMailHtml('<p>plain</p>', false).blockedImages).toBe(0)
  })
})

describe('buildMailFrameDocument', () => {
  it('forbids everything but inline images by default', () => {
    const doc = buildMailFrameDocument('<p>x</p>', false)
    expect(doc).toContain("default-src 'none'")
    expect(doc).toContain('img-src data:;')
    expect(doc).not.toContain('https:')
  })

  it('allows https images only on request', () => {
    expect(buildMailFrameDocument('<p>x</p>', true)).toContain('img-src data: https:')
  })
})
