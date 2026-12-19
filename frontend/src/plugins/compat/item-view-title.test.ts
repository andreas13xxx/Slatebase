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

  // Regression: Hover Editor patches ItemView.load() and calls `this.headerEl.createDiv(...)`
  // for every view, which made Notebook Navigator fail with "headerEl is undefined".
  it('exposes headerEl as the first child of containerEl, without creating iconEl', () => {
    const view = new ItemView({ app: {} } as never)
    expect(view.headerEl).toBe(view.containerEl.children[0])
    expect(view.headerEl).toBeInstanceOf(HTMLElement)
    expect(view.iconEl).toBeUndefined()
  })

  it('puts addAction() buttons into headerEl', () => {
    const view = new ItemView({ app: {} } as never)
    const button = view.addAction('file', 'Test', () => {})
    expect(view.headerEl.contains(button)).toBe(true)
  })
})
