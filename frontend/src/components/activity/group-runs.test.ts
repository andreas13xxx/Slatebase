import { describe, it, expect } from 'vitest'
import type { ActivityEvent } from '../../types'
import { groupActivityRows, groupLookAlikeRuns } from './group-runs'

const T0 = Date.parse('2026-11-28T12:00:00Z')

function evt(id: string, secondsAgo: number, over: Partial<ActivityEvent> = {}): ActivityEvent {
  const ts = new Date(T0 - secondsAgo * 1000).toISOString()
  return { id, type: 'note.deleted', timestamp: ts, lastModified: ts, path: `${id}.md`, user: 'anna', ...over }
}

function kinds(events: ActivityEvent[]): string[] {
  return groupLookAlikeRuns(events).map(r => r.kind)
}

describe('groupLookAlikeRuns', () => {
  it('folds neighbouring look-alike events into one group', () => {
    const rows = groupLookAlikeRuns([evt('c', 0), evt('b', 5), evt('a', 10)])
    expect(rows).toHaveLength(1)
    const row = rows[0]
    expect(row?.kind).toBe('group')
    if (row?.kind === 'group') {
      expect(row.key).toBe('a')
      expect(row.events.map(e => e.id)).toEqual(['c', 'b', 'a'])
    }
  })

  it('keeps a lone event single', () => {
    expect(kinds([evt('a', 0)])).toEqual(['single'])
  })

  it('splits on a long pause', () => {
    expect(kinds([evt('c', 0), evt('b', 5), evt('a', 500)])).toEqual(['group', 'single'])
  })

  it('splits on another type, user or origin', () => {
    expect(kinds([evt('b', 0), evt('a', 5, { type: 'note.created' })])).toEqual(['single', 'single'])
    expect(kinds([evt('b', 0), evt('a', 5, { user: 'bob' })])).toEqual(['single', 'single'])
    expect(kinds([evt('b', 0), evt('a', 5, { origin: 'mcp' })])).toEqual(['single', 'single'])
  })

  it('treats a missing origin as web', () => {
    expect(kinds([evt('b', 0), evt('a', 5, { origin: 'web' })])).toEqual(['group'])
  })

  it('does not fold around an unrelated event', () => {
    expect(kinds([evt('c', 0), evt('x', 2, { type: 'note.created' }), evt('a', 4)])).toEqual(['single', 'single', 'single'])
  })

  it('never nests sync summaries', () => {
    expect(kinds([evt('b', 0, { type: 'sync.completed' }), evt('a', 5, { type: 'sync.completed' })])).toEqual(['single', 'single'])
  })
})

describe('groupActivityRows', () => {
  it('folds events of one file across types and across unrelated events', () => {
    const rows = groupActivityRows([
      evt('d', 0, { type: 'note.edited', path: 'a.md' }),
      evt('x', 20, { type: 'note.created', path: 'other.md' }),
      evt('c', 60, { type: 'note.moved', path: 'a.md' }),
      evt('a', 120, { type: 'note.created', path: 'a.md' }),
    ])
    expect(rows.map(r => r.kind)).toEqual(['group', 'single'])
    const g = rows[0]
    if (g?.kind === 'group') {
      expect(g.path).toBe('a.md')
      expect(g.events.map(e => e.id)).toEqual(['d', 'c', 'a'])
    }
  })

  it('starts a new group after a long pause', () => {
    const rows = groupActivityRows([evt('c', 0, { path: 'a.md' }), evt('b', 5, { path: 'a.md' }), evt('a', 5000, { path: 'a.md' })])
    expect(rows.map(r => r.kind)).toEqual(['group', 'single'])
  })

  it('keeps users and origins apart', () => {
    const rows = groupActivityRows([evt('b', 0, { path: 'a.md' }), evt('a', 5, { path: 'a.md', user: 'bob' })])
    expect(rows.map(r => r.kind)).toEqual(['single', 'single'])
  })

  it('still folds look-alike runs of different files', () => {
    expect(groupActivityRows([evt('c', 0), evt('b', 5), evt('a', 10)]).map(r => r.kind)).toEqual(['group'])
  })

  it('never nests sync summaries', () => {
    const s = (id: string, sec: number) => evt(id, sec, { type: 'sync.completed', path: '/' })
    expect(groupActivityRows([s('b', 0), s('a', 5)]).map(r => r.kind)).toEqual(['single', 'single'])
  })
})
