import { describe, expect, it } from 'vitest'
import { omitExcludedFromGraph } from './graphRoutes.js'
import type { GraphData } from '../link-index/types.js'

const graph: GraphData = {
  nodes: [
    { id: 'a.md', type: 'file', path: 'a.md', label: 'a', exists: true },
    { id: 'Private/s.md', type: 'file', path: 'Private/s.md', label: 's', exists: true },
    { id: 'b.md', type: 'file', path: 'b.md', label: 'b', exists: true },
    { id: 'tag:only-private', type: 'tag', label: '#only-private', exists: true },
    { id: 'tag:shared', type: 'tag', label: '#shared', exists: true },
  ],
  edges: [
    { source: 'a.md', target: 'Private/s.md', type: 'link' },
    { source: 'a.md', target: 'b.md', type: 'link' },
    { source: 'Private/s.md', target: 'tag:only-private', type: 'tag' },
    { source: 'a.md', target: 'tag:shared', type: 'tag' },
  ],
}

describe('omitExcludedFromGraph', () => {
  it('returns the graph itself when nothing is excluded', () => {
    expect(omitExcludedFromGraph(graph, () => false)).toBe(graph)
  })

  it('drops excluded file nodes, their edges, and tag nodes nothing reaches any more', () => {
    const result = omitExcludedFromGraph(graph, (p) => p.startsWith('Private/'))
    expect(result.nodes.map((n) => n.id)).toEqual(['a.md', 'b.md', 'tag:shared'])
    expect(result.edges).toEqual([
      { source: 'a.md', target: 'b.md', type: 'link' },
      { source: 'a.md', target: 'tag:shared', type: 'tag' },
    ])
  })
})
