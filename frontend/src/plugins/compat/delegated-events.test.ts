import { describe, it, expect, vi, beforeEach } from 'vitest'
import { installDelegatedEvents } from './delegated-events'

type Delegating = { on: (...a: unknown[]) => void; off: (...a: unknown[]) => void }

describe('installDelegatedEvents', () => {
  beforeEach(() => {
    installDelegatedEvents()
    document.body.innerHTML = '<div class="tag"><span class="inner">x</span></div><p class="other">y</p>'
  })

  it('works on document with selector, passes delegate target', () => {
    const fn = vi.fn()
    ;(document as unknown as Delegating).on('click', '.tag', fn)
    document.querySelector('.inner')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    document.querySelector('.other')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(fn).toHaveBeenCalledTimes(1)
    expect(fn.mock.calls[0]![1]).toBe(document.querySelector('.tag'))
    ;(document as unknown as Delegating).off('click', '.tag', fn)
  })

  it('off removes the listener', () => {
    const fn = vi.fn()
    const d = document as unknown as Delegating
    d.on('click', '.tag', fn)
    d.off('click', '.tag', fn)
    document.querySelector('.tag')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(fn).not.toHaveBeenCalled()
  })

  it('honours capture option', () => {
    const fn = vi.fn()
    const d = document as unknown as Delegating
    d.on('click', '.tag', fn, { capture: true })
    const stop = (e: Event) => e.stopPropagation()
    document.querySelector('.tag')!.addEventListener('click', stop)
    document.querySelector('.tag')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(fn).toHaveBeenCalledTimes(1)
    d.off('click', '.tag', fn, { capture: true })
  })

  it('supports the two-argument form on elements', () => {
    const fn = vi.fn()
    const el = document.querySelector('.other') as unknown as Delegating
    el.on('click', fn)
    ;(el as unknown as HTMLElement).click()
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('warns when no listener is given', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(document as unknown as Delegating).on('click', '.tag')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
