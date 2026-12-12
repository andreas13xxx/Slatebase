import { describe, it, expect } from 'vitest'
import { createGraphInternalPluginStub, createSwitcherInternalPluginStub } from './internal-plugin-stubs'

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
})
