import { describe, it, expect } from 'vitest'
import { createBookmarksInternalPluginStub, createGraphInternalPluginStub, createSwitcherInternalPluginStub, ensureInstanceEvents } from './internal-plugin-stubs'

type GraphViews = { localgraph: (leaf: unknown) => { engine: { constructor: { prototype: object } } }; graph: (leaf: unknown) => unknown }

describe('internal plugin stubs', () => {
  it('graph: localgraph() returns a view whose engine has a patchable prototype', () => {
    const views = createGraphInternalPluginStub()['views'] as GraphViews
    const view = views.localgraph({})
    const proto = view.engine.constructor.prototype as Record<string, unknown>
    expect(typeof proto['onNodeHover']).toBe('function')
    expect(typeof proto['onNodeUnhover']).toBe('function')
    expect(views.graph({})).toBeTruthy()
  })

  it('switcher: instance.QuickSwitcherModal is a class with an open() prototype method', () => {
    const instance = createSwitcherInternalPluginStub()['instance'] as { QuickSwitcherModal: { prototype: Record<string, unknown> } }
    expect(typeof instance.QuickSwitcherModal.prototype['open']).toBe('function')
  })

  it('bookmarks: instance has events and an empty item list', () => {
    const plugin = ensureInstanceEvents('bookmarks', createBookmarksInternalPluginStub() as { instance: { on: (e: string, cb: () => void) => unknown; items: unknown[] } })
    expect(typeof plugin.instance.on('changed', () => {})).toBe('object')
    expect(plugin.instance.items).toEqual([])
  })

  it('ensureInstanceEvents: adds working on/trigger to an instance without them, once', () => {
    const plugin = ensureInstanceEvents('x', { instance: { options: {} } }) as { instance: { on: (e: string, cb: (v: number) => void) => unknown; trigger: (e: string, v: number) => void; options: object } }
    let got = 0
    plugin.instance.on('changed', (v) => { got = v })
    plugin.instance.trigger('changed', 7)
    expect(got).toBe(7)
    expect(Object.keys(plugin.instance)).toEqual(['options'])
  })
})
