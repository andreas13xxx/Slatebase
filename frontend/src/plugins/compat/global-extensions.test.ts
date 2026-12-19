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
