import { describe, it, expect, vi, afterEach } from 'vitest'

const graphFile = vi.hoisted(() => ({ values: {} as Record<string, unknown>, update: vi.fn() }))
const personal = vi.hoisted(() => ({ hops: 2, save: vi.fn() }))
vi.mock('../../state/vaultGraphStore', async () => {
  const { GRAPH_CONFIG_DEFAULTS } = await import('@slatebase/shared-contracts')
  return {
    getGraphValue: (key: string) => (key in graphFile.values ? graphFile.values[key] : (GRAPH_CONFIG_DEFAULTS as Record<string, unknown>)[key]),
    updateGraph: (patch: Record<string, unknown>) => { graphFile.update(patch); Object.assign(graphFile.values, patch); return Promise.resolve() },
    onGraphChange: () => () => {},
  }
})
vi.mock('../../components/graph-config', () => ({
  loadGraphConfig: () => ({ localGraph: { hops: personal.hops } }),
  saveGraphConfig: (config: { localGraph: { hops: number } }) => { personal.save(config); personal.hops = config.localGraph.hops },
}))

import { GraphEngine, createGraphViewHandle, registerGraphHost, readGraphOptions, writeGraphOptions, __resetGraphEnginesForTests, type GraphHost } from './graph-engine'
import { resetLogDedup } from './log'

function createMockHost(kind: 'graph' | 'localgraph' = 'graph'): GraphHost & { calls: string[] } {
  const calls: string[] = []
  let view = { scale: 1, panX: 0, panY: 0, width: 800, height: 600 }
  return {
    calls,
    kind,
    focusFile: () => (kind === 'localgraph' ? 'a.md' : ''),
    nodes: () => [
      { id: 'a.md', type: '', x: 1, y: 2, weight: 1, label: 'a' },
      { id: 'missing', type: 'unresolved', x: 3, y: 4, weight: 1, label: 'missing' },
    ],
    links: () => [{ source: 'a.md', target: 'missing' }],
    view: () => view,
    setView: (patch) => { view = { ...view, ...patch } },
    hover: (_e, id) => { calls.push('hover:' + id) },
    unhover: () => { calls.push('unhover') },
    click: (_e, id) => { calls.push('click:' + id) },
    rightClick: (_e, id) => { calls.push('right:' + id) },
    refresh: () => { calls.push('refresh') },
    updateSearch: () => { calls.push('updateSearch') },
  }
}

describe('graph engine', () => {
  afterEach(() => { __resetGraphEnginesForTests(); resetLogDedup() })

  it('routes node events of the mounted graph through the engine prototype', () => {
    const host = createMockHost()
    const { engine } = registerGraphHost({}, host)
    const event = new MouseEvent('mouseover')
    engine.onNodeHover(event, 'a.md', '')
    engine.onNodeUnhover()
    engine.onNodeClick(event, 'a.md', '')
    engine.onNodeRightClick(event, 'a.md', '')
    expect(host.calls).toEqual(['hover:a.md', 'unhover', 'click:a.md', 'right:a.md'])
  })

  it('a prototype patch (as Hover Editor does) applies to the mounted graph', () => {
    const host = createMockHost('localgraph')
    registerGraphHost({}, host)
    const view = createGraphViewHandle('localgraph', {}, {}) as { engine: GraphEngine }
    const proto = view.engine.constructor.prototype as GraphEngine
    const original = proto.onNodeHover
    const seen: string[] = []
    proto.onNodeHover = function (this: GraphEngine, e, id, type) {
      if (type === 'unresolved') { seen.push(id); return }
      original.call(this, e, id, type)
    }
    try {
      view.engine.onNodeHover(new MouseEvent('mouseover'), 'missing', 'unresolved')
      view.engine.onNodeHover(new MouseEvent('mouseover'), 'a.md', '')
    } finally {
      proto.onNodeHover = original
    }
    expect(seen).toEqual(['missing'])
    expect(host.calls).toEqual(['hover:a.md'])
    expect(view.engine.currentFocusFile).toBe('a.md')
  })

  it('renderer exposes nodes, links and lookup in Obsidian shape and moves the view', () => {
    const host = createMockHost()
    const { engine } = registerGraphHost({}, host)
    const { renderer } = engine
    expect(renderer.nodes.map((n) => n.id)).toEqual(['a.md', 'missing'])
    expect(renderer.links).toHaveLength(1)
    const a = renderer.nodeLookup['a.md']
    expect(a?.getRelated()).toEqual(['missing'])
    expect(a?.getDisplayText()).toBe('a')
    renderer.setScale(2)
    renderer.setPan(10, 20)
    expect([renderer.scale, renderer.panX, renderer.panY]).toEqual([2, 10, 20])
    renderer.zoomTo(4, { x: 0, y: 0 })
    expect([renderer.scale, renderer.panX, renderer.panY]).toEqual([4, 20, 40])
    renderer.changed()
    expect(host.calls).toContain('refresh')
  })

  it('without an open graph the view is detached and real use warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const view = createGraphViewHandle('graph', {}, {}) as { engine: GraphEngine }
    expect(view.engine.host).toBeNull()
    expect(view.engine.renderer.nodes).toEqual([])
    view.engine.onNodeClick(new MouseEvent('click'), 'x', '')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('unregister detaches the engine', () => {
    const { engine, unregister } = registerGraphHost({}, createMockHost())
    unregister()
    expect(engine.host).toBeNull()
    expect((createGraphViewHandle('graph', {}, {}) as { engine: GraphEngine }).engine).not.toBe(engine)
  })

  it('getOptions returns graph.json keys (plus the local graph radius); updateSearch reaches the graph', () => {
    graphFile.values = { showTags: true }
    const { engine } = registerGraphHost({}, createMockHost('localgraph'))
    const options = engine.getOptions()
    expect(options.showTags).toBe(true)
    expect(options.repelStrength).toBe(10)
    expect(options.localJumps).toBe(2)
    expect(readGraphOptions('graph').localJumps).toBeUndefined()
    engine.updateSearch()
    expect((engine.host as unknown as { calls: string[] }).calls).toContain('updateSearch')
  })

  it('setOptions writes changed graph.json keys and the radius, and refuses the rest visibly', async () => {
    graphFile.values = {}
    graphFile.update.mockClear()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await writeGraphOptions({ showTags: true, repelStrength: 10, search: 'tag:#x', localJumps: 9, localBacklinks: false, bogus: 1, linkDistance: 'far' })
    expect(graphFile.update).toHaveBeenCalledWith({ showTags: true, search: 'tag:#x' })
    expect(personal.hops).toBe(5)
    expect(warn.mock.calls.flat().join(' ')).toMatch(/localJumps.*localBacklinks.*bogus|bogus/)
    expect(warn.mock.calls.flat().join(' ')).toContain('linkDistance')
    warn.mockRestore()
  })
})
