import { describe, it, expect } from 'vitest'
import { countByType, buildHeatmap, buildDailySeries } from './activity-stats'
import type { ActivityEvent } from '../../types'

function evt(type: ActivityEvent['type'], timestamp: string): ActivityEvent {
  return { id: Math.random().toString(16).slice(2), type, timestamp, lastModified: timestamp, path: 'x.md', user: 'u' }
}

describe('countByType', () => {
  it('counts events per type, omitting absent types', () => {
    const counts = countByType([
      evt('note.created', '2026-01-01T00:00:00Z'),
      evt('note.created', '2026-01-01T01:00:00Z'),
      evt('note.edited', '2026-01-01T02:00:00Z'),
    ])
    expect(counts.get('note.created')).toBe(2)
    expect(counts.get('note.edited')).toBe(1)
    expect(counts.has('note.deleted')).toBe(false)
  })

  it('returns an empty map for no events', () => {
    expect(countByType([]).size).toBe(0)
  })
})

describe('buildHeatmap', () => {
  const now = new Date('2026-03-18T12:00:00') // a Wednesday (local)

  it('produces weeks × 7 cells', () => {
    const hm = buildHeatmap([], 10, now)
    expect(hm.weeks).toHaveLength(10)
    for (const week of hm.weeks) expect(week).toHaveLength(7)
    expect(hm.max).toBe(0)
  })

  it('puts the server count onto its calendar day and tracks the max', () => {
    const hm = buildHeatmap([{ date: '2026-03-18', count: 2 }, { date: '2026-03-17', count: 1 }], 10, now)
    expect(hm.weeks.flat().find(c => c.date === '2026-03-18')?.count).toBe(2)
    expect(hm.max).toBe(2)
  })

  it('ignores days outside the window', () => {
    const hm = buildHeatmap([{ date: '2025-01-01', count: 5 }], 10, now)
    expect(hm.max).toBe(0)
  })

  it('clamps weeks to at least 1', () => {
    const hm = buildHeatmap([], 0, now)
    expect(hm.weeks).toHaveLength(1)
  })
})

describe('buildDailySeries', () => {
  const now = new Date('2026-03-18T12:00:00')

  it('returns one count per day, oldest first, ending today', () => {
    const series = buildDailySeries([{ date: '2026-03-18', count: 2 }, { date: '2026-03-16', count: 1 }], 4, now)
    expect(series).toEqual([0, 1, 0, 2])
  })

  it('ignores days outside the window', () => {
    expect(buildDailySeries([{ date: '2026-01-01', count: 1 }], 3, now)).toEqual([0, 0, 0])
  })
})
