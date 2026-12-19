import { describe, it, expect, vi } from 'vitest'
import { applyGraphFileFilter, obsidianColorToCss, parseColorGroups, fetchSearchMatches, resolveGroupColors } from './graph-file-filter'
import type { GraphData } from '../types'

const data: GraphData = {
  nodes: [
    { id: 'a.md', type: 'file', path: 'a.md', label: 'a', exists: true },
    { id: 'b.md', type: 'file', path: 'b.md', label: 'b', exists: true },
    { id: 'img.png', type: 'file', path: 'img.png', label: 'img', exists: true },
    { id: 'missing', type: 'file', label: 'missing', exists: false },
    { id: 'lonely.md', type: 'file', path: 'lonely.md', label: 'lonely', exists: true },
    { id: '#tag', type: 'tag', label: '#tag', exists: true },
  ],
  edges: [
    { source: 'a.md', target: 'b.md', type: 'link' },
    { source: 'a.md', target: 'img.png', type: 'link' },
    { source: 'a.md', target: 'missing', type: 'link' },
    { source: 'b.md', target: '#tag', type: 'tag' },
  ],
} as unknown as GraphData

const base = { hideUnresolved: false, showAttachments: false, showOrphans: true, searchMatches: null }
const ids = (g: GraphData) => g.nodes.map((n) => n.id)

describe('applyGraphFileFilter', () => {
  it('hides attachments unless showAttachments, like Obsidian', () => {
    expect(ids(applyGraphFileFilter(data, base))).not.toContain('img.png')
    expect(ids(applyGraphFileFilter(data, { ...base, showAttachments: true }))).toContain('img.png')
  })

  it('hideUnresolved drops links to missing notes', () => {
    expect(ids(applyGraphFileFilter(data, base))).toContain('missing')
    expect(ids(applyGraphFileFilter(data, { ...base, hideUnresolved: true }))).not.toContain('missing')
  })

  it('showOrphans false drops unlinked nodes', () => {
    expect(ids(applyGraphFileFilter(data, { ...base, showOrphans: false }))).not.toContain('lonely.md')
  })

  it('search keeps only the found notes and tags linked to them', () => {
    const g = applyGraphFileFilter(data, { ...base, searchMatches: new Set(['b.md']) })
    expect(ids(g)).toEqual(expect.arrayContaining(['b.md', '#tag', 'missing']))
    expect(ids(g)).not.toContain('a.md')
    expect(g.edges.every((e) => ids(g).includes(e.source) && ids(g).includes(e.target))).toBe(true)
  })
})

describe('colour groups', () => {
  it('converts Obsidian colours and skips malformed groups', () => {
    expect(obsidianColorToCss({ a: 0.5, rgb: 0xff0080 })).toBe('rgba(255, 0, 128, 0.5)')
    expect(obsidianColorToCss({ rgb: 'x' })).toBeNull()
    expect(parseColorGroups([{ query: 'tag:#x', color: { a: 1, rgb: 255 } }, { query: '', color: { rgb: 1 } }, 'junk'])).toEqual([
      { query: 'tag:#x', color: 'rgba(0, 0, 255, 1)' },
    ])
  })

  it('the first group that finds a note colours it', async () => {
    const searchVault = vi.fn(async (_v: string, p: Record<string, string>) => ({
      results: p['query'] === 'one' ? [{ filePath: 'a.md' }] : [{ filePath: 'a.md' }, { filePath: 'b.md' }],
      truncated: false,
    }))
    const { colors } = await resolveGroupColors({ searchVault }, 'v', [{ query: 'one', color: 'red' }, { query: 'two', color: 'blue' }])
    expect([...colors]).toEqual([['a.md', 'red'], ['b.md', 'blue']])
  })

  it('reports a truncated search', async () => {
    const result = await fetchSearchMatches({ searchVault: async () => ({ results: [], truncated: true }) }, 'v', 'q')
    expect(result.truncated).toBe(true)
  })
})
