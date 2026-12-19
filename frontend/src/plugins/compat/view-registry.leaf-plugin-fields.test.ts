/**
 * Fields plugins attach to leaves (Vertical Tabs `guessedCreationTime`, Open Tab Settings
 * `openTabSettings`, make-md `isFlowBlock`) are not Obsidian API: unset they read
 * `undefined`, and reading them records no API gap.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { WorkspaceLeaf, ItemView } from './view-registry'
import { clearApiGaps, getApiGaps } from './api-gap-registry'

afterEach(() => {
  clearApiGaps()
  vi.restoreAllMocks()
})

describe('plugin-owned leaf fields', () => {
  it.each(['guessedCreationTime', 'openTabSettings', 'isFlowBlock'])(
    '%s reads undefined without a gap warning and keeps what a plugin assigns',
    (field) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const leaf = WorkspaceLeaf.wrapWithProxy(new WorkspaceLeaf({}))
      expect(leaf[field]).toBeUndefined()
      // plugin pattern: `{ ...leaf.openTabSettings, isPreview: true }`
      leaf[field] = { isPreview: true }
      expect(leaf[field]).toEqual({ isPreview: true })
      expect(warn).not.toHaveBeenCalled()
      expect(getApiGaps().some((g) => g.property === field)).toBe(false)
    },
  )

  it('still reports a genuinely missing leaf method', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const leaf = WorkspaceLeaf.wrapWithProxy(new WorkspaceLeaf({}))
    void leaf['notAnObsidianMethod']
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('deferred leaf (view type not registered yet)', () => {
  it('opens the view once the plugin registers the type, like Obsidian', async () => {
    const { ViewRegistry } = await import('./view-registry')
    const registry = new ViewRegistry()
    const leaf = registry.createLeaf({}, 'right-sidebar')
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    await leaf.setViewState({ type: 'late-view', active: true })
    expect(warn).not.toHaveBeenCalled()
    expect(leaf.getViewState().type).toBe('late-view')
    expect(leaf.view).toBeNull()

    const onOpen = vi.fn(async () => {})
    registry.registerView('late-view', (l) => {
      const view = new ItemView(l)
      view.getViewType = () => 'late-view'
      view.onOpen = onOpen
      return view
    }, 'p')
    await vi.waitFor(() => expect(onOpen).toHaveBeenCalled())
    expect(leaf.view?.getViewType()).toBe('late-view')
  })
})
