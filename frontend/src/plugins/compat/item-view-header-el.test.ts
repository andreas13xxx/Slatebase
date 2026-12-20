/**
 * Spaced Repetition's review queue view declares its own `headerEl` and sets it to `null` in its constructor.
 * Hover Editor patches `ItemView.prototype.load` and calls `this.headerEl.createDiv()`, which then threw
 * "Cannot read properties of null (reading 'createDiv')" for that view.
 */
import { describe, it, expect, beforeAll } from 'vitest'
import { installObsidianGlobals } from './install-globals'

beforeAll(() => {
  installObsidianGlobals()
})

type ItemViewLike = { headerEl: HTMLElement | null; containerEl: HTMLElement }
const construct = (): ItemViewLike => {
  const Ctor = window.obsidian?.['ItemView'] as new (leaf: unknown) => ItemViewLike
  return new Ctor({ app: {} })
}

describe('ItemView.headerEl', () => {
  it('is the view header', () => {
    const view = construct()
    expect(view.headerEl).toBe(view.containerEl.children[0])
  })

  it('falls back to the view header when a subclass assigns null', () => {
    const view = construct()
    view.headerEl = null
    expect(view.headerEl).toBe(view.containerEl.children[0])
  })

  it('returns the element a subclass assigned', () => {
    const view = construct()
    const own = document.createElement('div')
    view.headerEl = own
    expect(view.headerEl).toBe(own)
  })
})
