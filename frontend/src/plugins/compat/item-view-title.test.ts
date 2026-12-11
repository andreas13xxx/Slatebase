import { describe, expect, it } from 'vitest'
import { ItemView } from './view-registry'

// Regression: Smart Connections' release-notes view calls `this.titleEl.setText(...)` in onOpen().
describe('ItemView title element', () => {
  it('has a titleEl inside the header, before contentEl', () => {
    const view = new ItemView({ app: {} } as never)
    expect(view.titleEl).toBeInstanceOf(HTMLElement)
    expect(view.containerEl.children[0]?.contains(view.titleEl)).toBe(true)
    expect(view.containerEl.children[1]).toBe(view.contentEl)
  })
})
