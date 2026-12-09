import { describe, it, expect, afterEach, vi } from 'vitest'
import DOMPurify from 'dompurify'
import {
  renderDiagram,
  handleDiagramLinkClick,
  sanitizeDiagramSvg,
  diagramErrorMessage,
  DIAGRAM_LIMITS,
  DIAGRAM_LINK_SCHEMES,
} from './diagram-renderer'

function host(): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  return el
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('renderDiagram (Pele)', () => {
  it('mounts an SVG with Pele classes for a valid flowchart', async () => {
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A[Start] --> B[Ende]')
    expect(result.status).toBe('rendered')
    const svg = el.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.classList.contains('pele')).toBe(true)
    expect(el.textContent).toContain('Start')
  }, 60000)

  it('returns the parse error and leaves nothing mounted', async () => {
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A -->')
    expect(result.status).toBe('error')
    expect(el.querySelector('svg')).toBeNull()
  }, 60000)

  it('reports an unknown diagram type as an error', async () => {
    const el = host()
    const result = await renderDiagram(el, 'not a diagram at all')
    expect(result.status).toBe('error')
  }, 60000)

  it('blocks javascript: links and keeps obsidian:// links', async () => {
    const el = host()
    const result = await renderDiagram(
      el,
      'flowchart LR\n  A --> B\n  click A "javascript:alert(1)"\n  click B "obsidian://open?vault=v&file=Note.md"',
    )
    expect(result.status).toBe('rendered')
    const hrefs = [...el.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs.every((h) => !h || /^(https?|mailto|obsidian):/.test(h))).toBe(true)
    expect(hrefs).toContain('obsidian://open?vault=v&file=Note.md')
  }, 60000)

  it('draws HTML in a label as text, never as an element', async () => {
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B')
    expect(result.status).toBe('rendered')
    expect(el.querySelector('img')).toBeNull()
    expect(el.querySelector('[onerror]')).toBeNull()
  }, 60000)

  it('passes the SVG through DOMPurify before it reaches the page', async () => {
    const sanitize = vi.spyOn(DOMPurify, 'sanitize')
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A --> B')
    expect(result.status).toBe('rendered')
    expect(sanitize).toHaveBeenCalled()
    expect(String(sanitize.mock.calls[0][0])).toContain('<svg')
  }, 60000)

  it('refuses more edges than the limit with a translated message', async () => {
    const lines = Array.from({ length: DIAGRAM_LIMITS.maxEdges + 1 }, (_, i) => `  A${i} --> B${i}`)
    const result = await renderDiagram(host(), 'flowchart TD\n' + lines.join('\n'))
    expect(result).toEqual({ status: 'error', message: diagramErrorMessage({ code: 'limit' }) })
    expect(diagramErrorMessage({ code: 'limit' })).toContain(DIAGRAM_LIMITS.maxEdges.toLocaleString())
  }, 60000)

  it('refuses a source longer than the limit', async () => {
    const code = 'flowchart TD\n  A --> B\n%% ' + 'x'.repeat(DIAGRAM_LIMITS.limit)
    const result = await renderDiagram(host(), code)
    expect(result).toEqual({ status: 'error', message: diagramErrorMessage({ code: 'limit' }) })
  }, 60000)

  it('destroy() removes the link listeners', async () => {
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A --> B\n  click A "https://example.com/"')
    if (result.status !== 'rendered') throw new Error(result.status)
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const link = el.querySelector('a')
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(open).toHaveBeenCalledOnce()
    result.destroy()
    link?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(open).toHaveBeenCalledOnce()
  }, 60000)
})

describe('diagramErrorMessage', () => {
  it('keeps Pele messages for other errors', () => {
    expect(diagramErrorMessage(new Error('Syntax error'))).toBe('Syntax error')
  })
})

describe('sanitizeDiagramSvg', () => {
  it('drops scripts and event handlers but keeps obsidian: links', () => {
    const frag = sanitizeDiagramSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" class="pele" role="img"><script>alert(1)</script>' +
        '<a href="obsidian://open?vault=v"><text onclick="alert(1)">x</text></a>' +
        '<a href="javascript:alert(1)"><text>y</text></a></svg>',
    )
    const box = document.createElement('div')
    box.appendChild(frag)
    expect(box.querySelector('script')).toBeNull()
    expect(box.querySelector('[onclick]')).toBeNull()
    expect(box.querySelector('svg')?.getAttribute('role')).toBe('img')
    const hrefs = [...box.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    expect(hrefs).toContain('obsidian://open?vault=v')
    expect(hrefs.every((h) => !h || /^(https?|mailto|obsidian):/.test(h))).toBe(true)
  })

  it('allows only http, https, mailto and obsidian', () => {
    expect(DIAGRAM_LINK_SCHEMES).toEqual(['http', 'https', 'mailto', 'obsidian'])
  })
})

describe('handleDiagramLinkClick', () => {
  function clickOn(href: string, type = 'click', button = 0): MouseEvent {
    const a = document.createElementNS('http://www.w3.org/2000/svg', 'a')
    a.setAttribute('href', href)
    const text = document.createElementNS('http://www.w3.org/2000/svg', 'text')
    a.appendChild(text)
    document.body.appendChild(a)
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button })
    Object.defineProperty(event, 'target', { value: text })
    handleDiagramLinkClick(event)
    return event
  }

  it('routes obsidian://open to the Slatebase deep link', () => {
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location)
    const event = clickOn('obsidian://open?vault=My%20Vault&file=Notes%2FA.md')
    expect(event.defaultPrevented).toBe(true)
    expect(assign).toHaveBeenCalledWith('/open?vault=My%20Vault&file=Notes%2FA.md')
  })

  it('routes other obsidian:// actions to the confirmed protocol-action route', () => {
    const assign = vi.fn()
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign } as Location)
    clickOn('obsidian://adv-uri?filepath=a.md')
    expect(assign).toHaveBeenCalledWith('/obsidian?action=adv-uri&filepath=a.md')
  })

  it('opens web links in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const event = clickOn('https://example.com/')
    expect(event.defaultPrevented).toBe(true)
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer')
  })

  it('blocks a middle click on a relative link', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    const event = clickOn('/api/admin/delete', 'auxclick', 1)
    expect(event.defaultPrevented).toBe(true)
    expect(open).not.toHaveBeenCalled()
  })

  it('leaves a right click to the context menu', () => {
    const event = clickOn('/api/admin/delete', 'auxclick', 2)
    expect(event.defaultPrevented).toBe(false)
  })

  it('renderDiagram catches middle clicks on its diagram', async () => {
    const el = host()
    const result = await renderDiagram(el, 'flowchart LR\n  A --> B\n  click A "/api/admin/delete"')
    expect(result.status).toBe('rendered')
    const link = el.querySelector('a')
    expect(link).not.toBeNull()
    const event = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 })
    link?.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }, 60000)
})
