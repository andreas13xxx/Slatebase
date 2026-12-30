import { describe, expect, it } from 'vitest'
import { datesOf, emptySummary, newOverviewFile, overviewPath, periodsOf, renderOverviewBlock, summarizeDay } from './overview.js'
import type { DaySummary } from './overview.js'

const day = (date: string, km: number, stays: DaySummary['stays'], awayMs = 3_600_000): DaySummary => ({
  date, hasData: true, km, places: stays.length, awayMs, stays, hasRoute: false,
})

describe('periodsOf', () => {
  it('finds the ISO week, month and year', () => {
    const [week, month, year] = periodsOf('2026-12-23')
    expect(week).toMatchObject({ kind: 'week', id: '2026-W52', from: '2026-12-21', to: '2026-12-27' })
    expect(month).toMatchObject({ id: '2026-12', from: '2026-12-01', to: '2026-12-31' })
    expect(year).toMatchObject({ id: '2026', from: '2026-01-01', to: '2026-12-31' })
  })

  it('numbers weeks across the new year the ISO way', () => {
    expect(periodsOf('2027-01-01')[0]).toMatchObject({ id: '2026-W53', from: '2026-12-28', to: '2027-01-03' })
    expect(periodsOf('2024-12-30')[0]).toMatchObject({ id: '2025-W01' })
    expect(periodsOf('2026-01-01')[0]).toMatchObject({ id: '2026-W01', from: '2025-12-29' })
  })

  it('ends February and December right', () => {
    expect(periodsOf('2028-02-10')[1]?.to).toBe('2028-02-29')
    expect(periodsOf('2026-02-10')[1]?.to).toBe('2026-02-28')
  })

  it('lists every date of a period', () => {
    expect(datesOf(periodsOf('2026-12-23')[0] as never)).toHaveLength(7)
    expect(datesOf(periodsOf('2026-12-23')[2] as never)).toHaveLength(365)
    expect(overviewPath('OwnTracks', periodsOf('2026-12-23')[1] as never)).toBe('OwnTracks/Übersicht/2026-12.md')
  })
})

describe('renderOverviewBlock', () => {
  const [week, , year] = periodsOf('2026-12-23')
  const home = { lat: 50.1463, lon: 8.4937, name: 'Zuhause' }

  it('says so when there is nothing', () => {
    const { block, totals } = renderOverviewBlock(week as never, datesOf(week as never).map(emptySummary), 'OwnTracks')
    expect(block).toContain('Keine Aufenthalte erkannt.')
    expect(totals).toEqual({ km: 0, places: 0, days: 0 })
  })

  it('lists days, sums, the most visited places and a map', () => {
    const summaries = datesOf(week as never).map((d) =>
      d === '2026-12-21' ? day(d, 21.1, [{ ...home, ms: 7_200_000 }, { lat: 50.2, lon: 8.6, ms: 1_800_000 }]) :
      d === '2026-12-22' ? day(d, 11.3, [{ ...home, ms: 3_600_000 }]) : emptySummary(d))
    const { block, totals } = renderOverviewBlock(week as never, summaries, 'OwnTracks')
    expect(totals).toEqual({ km: 32.4, places: 3, days: 2 })
    expect(block).toContain('[[OwnTracks/2026/12/2026-12-21\\|Mo 21.12.]]')
    expect(block).toContain('| Mi 23.12. | – | – | – |')
    expect(block).toContain('**Summe:** 32.4 km an 2 Tagen')
    expect(block).toMatch(/\| !\[\[OwnTracks\/pins\/pin-1\.svg\]\] Zuhause \| 2 \| 3 Std \|/)
    expect(block).toContain('```leaflet')
    expect(block).toContain('marker:\n- "owntracks-1, 50.14630, 8.49370, , #1 Zuhause (3 Std)"')
  })

  it('makes a row per month for a year and links the month files', () => {
    const summaries = datesOf(year as never).map((d) => (d === '2026-12-21' ? day(d, 5, [{ ...home, ms: 60_000 * 30 }]) : emptySummary(d)))
    const { block } = renderOverviewBlock(year as never, summaries, 'OwnTracks')
    expect(block).toContain('| [[OwnTracks/Übersicht/2026-12\\|Dez]] | 1 | 5.0 | 1 |')
    expect(block).toContain('| Jan | – | – | – |')
  })

  it('draws the route files of the days with a way and lets the map zoom in', () => {
    const summaries = datesOf(week as never).map((d) =>
      d === '2026-12-22' ? { ...day(d, 11.3, [{ ...home, ms: 3_600_000 }]), hasRoute: true } :
      d === '2026-12-23' ? day(d, 2, [{ ...home, ms: 3_600_000 }]) : emptySummary(d))
    const { block } = renderOverviewBlock(week as never, summaries, 'OwnTracks', true)
    expect(block).toContain('maxZoom: 17')
    expect(block).toContain('|Satellit')
    expect(block).toContain('geojson: [[OwnTracks/2026/12/2026-12-22.geojson]]')
    expect(block).not.toContain('2026-12-23.geojson')
    expect(renderOverviewBlock(week as never, summaries, 'OwnTracks').block).not.toContain('geojson:')
  })

  it('writes several route files as one YAML list, never as a repeated key', () => {
    const summaries = datesOf(week as never).map((d) =>
      d === '2026-12-22' || d === '2026-12-23' ? { ...day(d, 3, [{ ...home, ms: 3_600_000 }]), hasRoute: true } : emptySummary(d))
    const { block } = renderOverviewBlock(week as never, summaries, 'OwnTracks', true)
    expect(block).toContain('geojson:\n- [[OwnTracks/2026/12/2026-12-22.geojson]]\n- [[OwnTracks/2026/12/2026-12-23.geojson]]')
    expect(block.match(/^geojson:/gm)).toHaveLength(1)
  })

  it('keeps the year map to places', () => {
    const summaries = datesOf(year as never).map((d) => (d === '2026-12-21' ? { ...day(d, 5, [{ ...home, ms: 60_000 }]), hasRoute: true } : emptySummary(d)))
    expect(renderOverviewBlock(year as never, summaries, 'OwnTracks', true).block).not.toContain('geojson:')
  })

  it('merges stays at one place without a name and cleans names', () => {
    const near = [{ lat: 50.12341, lon: 8.1, ms: 60_000 * 20 }, { lat: 50.12349, lon: 8.1, ms: 60_000 * 20 }]
    const { block } = renderOverviewBlock(week as never, [day('2026-12-21', 1, near), day('2026-12-22', 1, [{ lat: 1, lon: 1, name: 'A|B <x>', ms: 60_000 }])], 'OwnTracks')
    expect(block).toMatch(/\| !\[\[OwnTracks\/pins\/pin-1\.svg\]\] \[50\.1234, 8\.1000\].*\| 1 \| 40 Min \|/)
    expect(block).toContain('A/B x')
    expect(block).not.toContain('<x>')
  })
})

describe('summarizeDay and newOverviewFile', () => {
  it('adds up the time on the way and the stays', () => {
    const s = summarizeDay('2026-12-21', {
      km: 4,
      places: 1,
      segments: [
        { type: 'stay', start: 0, end: 3_600_000, lat: 1, lon: 2, name: 'X' },
        { type: 'leg', start: 3_600_000, end: 5_400_000, distanceM: 4000 },
      ],
    })
    expect(s).toMatchObject({ hasData: true, awayMs: 1_800_000, km: 4, hasRoute: false })
    expect(s.stays).toEqual([{ lat: 1, lon: 2, name: 'X', ms: 3_600_000 }])
    expect(summarizeDay('2026-12-21', { km: 0, places: 0, segments: [] }).hasData).toBe(false)
    const track = [{ lat: 1, lon: 2 }, { lat: 1.1, lon: 2.1 }]
    expect(summarizeDay('2026-12-21', { km: 4, places: 0, segments: [{ type: 'leg', start: 0, end: 1, distanceM: 4000, path: track }] }).hasRoute).toBe(true)
  })

  it('starts a file with the marker frontmatter', () => {
    const [week] = periodsOf('2026-12-23')
    const text = newOverviewFile(week as never, '<!--ot:start-->\n<!--ot:end-->', { km: 3, places: 2, days: 1 })
    expect(text).toMatch(/^---\nowntracks: true\noverview: week\nperiod: 2026-W52\nplaces: 2\nkm: 3\n---\n\n# Woche 52, 2026/)
  })
})
