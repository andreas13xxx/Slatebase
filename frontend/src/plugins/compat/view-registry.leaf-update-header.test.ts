/**
 * `WorkspaceLeaf.updateHeader()` exists in Obsidian and plugins patch it with monkey-around
 * (Day Planner): the patch calls the original it was handed, so a missing method crashes
 * `setViewState()` with "reading 'apply'".
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { ItemView, ViewRegistry, WorkspaceLeaf } from './view-registry'

class PlannerView extends ItemView {
  getViewType(): string { return 'planner-timeline' }
  getDisplayText(): string { return 'Timeline' }
  getIcon(): string { return 'calendar-clock' }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('WorkspaceLeaf.updateHeader', () => {
  it('is a real method a monkey-around style patch can wrap and call through', async () => {
    const original = WorkspaceLeaf.prototype.updateHeader
    expect(typeof original).toBe('function')
    const patched = vi.fn(function (this: WorkspaceLeaf) { return original.apply(this) })
    WorkspaceLeaf.prototype.updateHeader = patched
    try {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const registry = new ViewRegistry()
      registry.registerView('planner-timeline', (leaf) => new PlannerView(leaf), 'day-planner')
      const leaf = registry.createLeaf({}, 'right-sidebar')
      await leaf.setViewState({ type: 'planner-timeline', active: true })
      expect(patched).toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
      expect(leaf.view?.getViewType()).toBe('planner-timeline')
    } finally {
      WorkspaceLeaf.prototype.updateHeader = original
    }
  })

  it('writes the view title and icon into a header that is not on screen', async () => {
    const registry = new ViewRegistry()
    registry.registerView('planner-timeline', (leaf) => new PlannerView(leaf), 'day-planner')
    const leaf = registry.createLeaf({}, 'right-sidebar')
    await leaf.setViewState({ type: 'planner-timeline' })
    expect(leaf.tabHeaderInnerTitleEl.textContent).toBe('Timeline')
    expect(leaf.tabHeaderInnerIconEl.dataset['icon']).toBe('calendar-clock')
  })
})

describe('WorkspaceLeaf.canNavigate and serialize', () => {
  it('blocks navigation while pinned and serializes the layout node', () => {
    const leaf = new WorkspaceLeaf({})
    expect(leaf.canNavigate()).toBe(true)
    leaf.setPinned(true)
    expect(leaf.canNavigate()).toBe(false)
    expect(leaf.serialize()).toMatchObject({ type: 'leaf', pinned: true, state: { type: '' } })
  })
})
