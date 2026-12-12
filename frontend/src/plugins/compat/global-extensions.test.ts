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
