import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { HoverPopover, __resetHoverPopoversForTests } from './hover-popover'
import { PopoverState } from './obsidian-api-extensions'

describe('HoverPopover', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { __resetHoverPopoversForTests(); vi.useRealTimers(); document.body.innerHTML = '' })

  function target(): HTMLElement {
    const el = document.createElement('a')
    document.body.appendChild(el)
    return el
  }

  it('shows after the wait time, attached to the document, and becomes the parent\'s popover', () => {
    const parent = { hoverPopover: null as HoverPopover | null }
    const popover = new HoverPopover(parent, target(), 100)
    const onShow = vi.spyOn(popover, 'onShow')
    expect(parent.hoverPopover).toBe(popover)
    expect(popover.hoverEl.isConnected).toBe(false)
    vi.advanceTimersByTime(100)
    expect(popover.state).toBe(PopoverState['Shown'])
    expect(popover.hoverEl.isConnected).toBe(true)
    expect(popover.hoverEl.classList.contains('hover-popover')).toBe(true)
    expect(onShow).toHaveBeenCalled()
  })

  it('hides a moment after the pointer left target and popover, and stays while on the popover', () => {
    const el = target()
    const parent = { hoverPopover: null as HoverPopover | null }
    const popover = new HoverPopover(parent, el, 0)
    vi.advanceTimersByTime(0)
    el.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: popover.hoverEl, bubbles: true }))
    vi.advanceTimersByTime(500)
    expect(popover.state).toBe(PopoverState['Shown'])
    popover.hoverEl.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: document.body, bubbles: true }))
    expect(popover.state).toBe(PopoverState['Hiding'])
    vi.advanceTimersByTime(300)
    expect(popover.state).toBe(PopoverState['Hidden'])
    expect(popover.hoverEl.isConnected).toBe(false)
    expect(parent.hoverPopover).toBeNull()
  })

  it('never shows when the pointer leaves before the wait time', () => {
    const el = target()
    const popover = new HoverPopover(null, el, 300)
    el.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: document.body, bubbles: true }))
    vi.advanceTimersByTime(300)
    expect(popover.state).toBe(PopoverState['Hidden'])
    expect(popover.hoverEl.isConnected).toBe(false)
  })

  it('a new popover of the same parent replaces the old one', () => {
    const parent = { hoverPopover: null as HoverPopover | null }
    const first = new HoverPopover(parent, target(), 0)
    const second = new HoverPopover(parent, target(), 0)
    expect(first.state).toBe(PopoverState['Hidden'])
    expect(parent.hoverPopover).toBe(second)
  })
})
