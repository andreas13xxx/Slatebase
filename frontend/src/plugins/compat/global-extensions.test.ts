import { describe, it, expect } from 'vitest'
import './global-extensions'

type ShowHide = HTMLElement & { show(): void; hide(): void }

describe('HTMLElement.show/hide', () => {
  it('hide() hides and show() restores the element', () => {
    const el = document.createElement('div') as ShowHide
    el.hide()
    expect(el.style.display).toBe('none')
    el.show()
    expect(el.style.display).toBe('')
  })
})

describe('SVGElement.show/hide/toggle', () => {
  it('works on SVG elements, as plugins call them on setIcon() results', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGElement & {
      show(): void
      hide(): void
      toggle(show: boolean): void
      toggleVisibility(visible: boolean): void
    }
    svg.hide()
    expect(svg.style.display).toBe('none')
    svg.show()
    expect(svg.style.display).toBe('')
    svg.toggle(false)
    expect(svg.style.display).toBe('none')
    svg.toggleVisibility(true)
    expect(svg.style.display).toBe('')
  })
})

describe('createSvg', () => {
  const g = window as unknown as {
    createSvg(tag: string, o?: unknown, cb?: (el: SVGElement) => void): SVGElement
  }

  it('treats a string option as the class, not as text', () => {
    const el = g.createSvg('svg', 'a b')
    expect(el.getAttribute('class')).toBe('a b')
    expect(el.textContent).toBe('')
  })

  it('Node.createSvg appends to the node and prepends on request', () => {
    const parent = document.createElement('div') as HTMLElement & {
      createSvg(tag: string, o?: unknown): SVGElement
    }
    const first = parent.createSvg('svg', { cls: ['x', 'y'], attr: { width: 3 } })
    const second = parent.createSvg('g', { prepend: true })
    expect(first.getAttribute('class')).toBe('x y')
    expect(first.getAttribute('width')).toBe('3')
    expect(parent.firstChild).toBe(second)
    expect(parent.lastChild).toBe(first)
  })
})

describe('String.format', () => {
  it('fills {n} and keeps unknown indexes', () => {
    const s = '{0}-{1}-{2}' as string & { format(...a: string[]): string }
    expect(s.format('a', 'b')).toBe('a-b-{2}')
  })
})

describe('isBoolean / ready', () => {
  it('isBoolean only accepts booleans', () => {
    const w = window as unknown as { isBoolean(o: unknown): boolean }
    expect(w.isBoolean(false)).toBe(true)
    expect(w.isBoolean(0)).toBe(false)
  })

  it('ready runs at once when the DOM is loaded', () => {
    let ran = false
    ;(window as unknown as { ready(fn: () => void): void }).ready(() => {
      ran = true
    })
    expect(ran).toBe(true)
  })
})

describe('Object.each', () => {
  it('passes the context as this and stops on false', () => {
    const each = (Object as unknown as {
      each(o: object, cb: (this: { min: number }, v: number) => boolean, ctx: object): boolean
    }).each
    const cb = function (this: { min: number }, v: number) {
      return v > this.min
    }
    expect(each({ a: 1, b: 2 }, cb, { min: 0 })).toBe(true)
    expect(each({ a: 1, b: 2 }, cb, { min: 1 })).toBe(false)
  })
})

describe('Node.setChildrenInPlace', () => {
  it('keeps children that stay in place attached', () => {
    const p = document.createElement('p')
    const a = p.appendChild(document.createElement('a'))
    const b = p.appendChild(document.createElement('b'))
    const c = document.createElement('i')
    let removed = 0
    new MutationObserver(() => {}).observe(p, { childList: true })
    const orig = p.removeChild.bind(p)
    p.removeChild = ((n: Node) => {
      removed++
      return orig(n)
    }) as typeof p.removeChild
    ;(p as unknown as { setChildrenInPlace(c: Node[]): void }).setChildrenInPlace([a, c])
    expect(Array.from(p.childNodes)).toEqual([a, c])
    expect(b.parentNode).toBeNull()
    expect(removed).toBe(1)
  })
})

describe('ajax', () => {
  it('ajaxPromise resolves with the response and ajax sends JSON objects', async () => {
    const sent: { headers: Record<string, string>; body: unknown }[] = []
    class FakeXhr {
      status = 200
      response = 'ok'
      withCredentials = false
      headers: Record<string, string> = {}
      onload: () => void = () => {}
      onerror: () => void = () => {}
      open() {}
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v
      }
      send(body: unknown) {
        sent.push({ headers: this.headers, body })
        queueMicrotask(() => this.onload())
      }
    }
    const real = globalThis.XMLHttpRequest
    globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest
    try {
      const w = window as unknown as { ajaxPromise(o: object): Promise<unknown> }
      await expect(w.ajaxPromise({ url: 'x', method: 'POST', data: { a: 1 } })).resolves.toBe('ok')
      expect(sent[0]?.body).toBe('{"a":1}')
      expect(sent[0]?.headers['Content-Type']).toBe('application/json')
    } finally {
      globalThis.XMLHttpRequest = real
    }
  })
})
