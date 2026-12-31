import { parse as parseYaml } from 'yaml'
import { describe, expect, it } from 'vitest'
import {
  DAILY_END, DAILY_START, DAY_END, DAY_START,
  addDays, applyDailyBlock, buildRoutes, fitView, formatDuration, placeNumbers, zoneDayBounds, isKnownZone, isOwnTracksDayFile, renderDailyBlock, renderDayFile, zoneParts,
} from './render.js'
import type { DaySegment, Stay } from './types.js'

const ZONE = 'Europe/Berlin'
// 2026-12-13 is a Sunday. Berlin is UTC+1 in winter.
const ms = (iso: string): number => Date.parse(iso)

const SEGMENTS: DaySegment[] = [
  { type: 'stay', start: ms('2026-12-13T07:10:00Z'), end: ms('2026-12-13T16:30:00Z'), lat: 50.1, lon: 8.5, name: 'Zuhause' },
  { type: 'leg', start: ms('2026-12-13T16:30:00Z'), end: ms('2026-12-13T16:50:00Z'), distanceM: 4200 },
  { type: 'stay', start: ms('2026-12-13T17:05:00Z'), end: ms('2026-12-13T18:40:00Z'), lat: 50.2, lon: 8.6 },
]
const STATS = { km: 4.2, places: 2 }

describe('zoneParts and formatDuration', () => {
  it('reads local date, time and weekday in the zone', () => {
    expect(zoneParts(ms('2026-12-13T23:30:00Z'), ZONE)).toEqual({ date: '2026-12-14', time: '00:30', weekday: 'Mo' })
    expect(zoneParts(ms('2026-12-13T07:10:00Z'), ZONE)).toMatchObject({ date: '2026-12-13', time: '08:10', weekday: 'So' })
  })
  it('formats durations', () => {
    expect(formatDuration(20_000)).toBe('< 1 Min')
    expect(formatDuration(20 * 60_000)).toBe('20 Min')
    expect(formatDuration(120 * 60_000)).toBe('2 Std')
    expect(formatDuration(560 * 60_000)).toBe('9 Std 20 Min')
  })
  it('knows real zones only', () => {
    expect(isKnownZone('Europe/Berlin')).toBe(true)
    expect(isKnownZone('Mars/Base')).toBe(false)
  })
})

describe('placeNumbers', () => {
  it('gives a place that is visited again the same number', () => {
    const stay = (lat: number, name?: string): Stay => ({ type: 'stay', start: 0, end: 1, lat, lon: 8.5, ...(name ? { name } : {}) })
    expect(placeNumbers([stay(50.1, 'Zuhause'), stay(50.2, 'Büro'), stay(50.1, 'Zuhause'), stay(50.3), stay(50.3)])).toEqual([1, 2, 1, 3, 3])
  })
})

describe('renderDayFile', () => {
  it('names the estimated means of transport of a way', () => {
    const segments = SEGMENTS.map((s) => (s.type === 'leg' ? { ...s, mode: 'bike' as const } : s))
    const result = renderDayFile('2026-12-13', segments, STATS, ZONE, null)
    expect(result.ok && result.text).toContain('| 17:30–17:50 | Weg · 🚲 Fahrrad (geschätzt) | 20 Min | 4.2 km |')
  })

  it('writes a new file with header, table and map', () => {
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, null)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.text).toContain('owntracks: true')
    expect(result.text).toContain('places: 2')
    expect(result.text).toContain('# So, 13.12.2026')
    expect(result.text).toContain('| 08:10–17:30 | 📍 #1 Zuhause | 9 Std 20 Min |')
    expect(result.text).toContain('| 17:30–17:50 | Weg | 20 Min | 4.2 km |')
    expect(result.text).toContain('| 18:05–19:40 | 📍 #2 Ort |')
    expect(result.text).toContain('```leaflet')
    expect(result.text).toContain(DAY_START)
    expect(result.text).toContain(DAY_END)
    expect(isOwnTracksDayFile(result.text)).toBe(true)
  })

  it('says so when nothing was found', () => {
    const result = renderDayFile('2026-12-13', [], { km: 0, places: 0 }, ZONE, null)
    expect(result.ok && result.text).toContain('Keine Aufenthalte erkannt.')
    expect(result.ok && result.text).not.toContain('leaflet')
  })

  it('rewrites only the managed part and keeps the hand-written text', () => {
    const first = renderDayFile('2026-12-13', [SEGMENTS[0] as DaySegment], { km: 0, places: 1 }, ZONE, null)
    if (!first.ok) throw new Error('first')
    const edited = `${first.text.replace('# So, 13.12.2026', '# Mein Sonntag')}\nMeine Notiz unten.\n`
    const second = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, edited)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    expect(second.text).toContain('# Mein Sonntag')
    expect(second.text).toContain('Meine Notiz unten.')
    expect(second.text).toContain('17:30–17:50')
    expect(second.text).toContain('places: 2')
    expect(second.text).toContain('km: 4.2')
  })

  it('gives the same text when nothing changed', () => {
    const first = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, null)
    if (!first.ok) throw new Error('first')
    const again = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, first.text)
    expect(again).toEqual({ ok: true, text: first.text })
  })

  it('refuses a note of the user that is not an OwnTracks day file', () => {
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, '# Meine Notiz\n')
    expect(result.ok).toBe(false)
    expect(!result.ok && result.reason).toContain('eigene Notiz')
  })

  it('refuses a file with broken markers', () => {
    const text = `---\nowntracks: true\ndate: 2026-12-13\n---\n\n${DAY_END}\n${DAY_START}\n`
    expect(renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, text).ok).toBe(false)
    const half = `---\nowntracks: true\n---\n\n${DAY_START}\nx\n`
    expect(renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, half).ok).toBe(false)
  })

  it('appends the block when an OwnTracks file lost its markers', () => {
    const text = '---\nowntracks: true\ndate: 2026-12-13\nplaces: 0\nkm: 0\n---\n\n# Titel\n'
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, text)
    expect(result.ok && result.text).toContain('# Titel')
    expect(result.ok && result.text).toContain(DAY_START)
  })

  it('keeps a dollar sign in the header of the user from acting as a pattern', () => {
    const text = '---\nowntracks: true\nnote: "$& $1"\nplaces: 0\nkm: 0\n---\n\n' + `${DAY_START}\nold\n${DAY_END}\n`
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, text)
    expect(result.ok && result.text).toContain('note: "$& $1"')
  })

  it('cleans a place name that would break the table', () => {
    const evil: DaySegment[] = [{ type: 'stay', start: 0, end: 3_600_000, lat: 1, lon: 1, name: 'a|b\n<!--ot:end-->' }]
    const result = renderDayFile('2026-12-13', evil, { km: 0, places: 1 }, ZONE, null)
    expect(result.ok && result.text.split(DAY_END)).toHaveLength(2)
    expect(result.ok && result.text).toContain('a/b ot:end')
  })
})

describe('daily note block', () => {
  const block = renderDailyBlock(SEGMENTS, ZONE, 'OwnTracks/2026/12/2026-12-13')

  it('lists the stays and links the day file', () => {
    expect(block).toContain('- 08:10–17:30 Zuhause (9 Std 20 Min)')
    expect(block).toContain('- 18:05–19:40 [50.2000, 8.6000]')
    expect(block).toContain('→ [[OwnTracks/2026/12/2026-12-13|Tagesdatei]]')
    expect(block.startsWith(DAILY_START)).toBe(true)
    expect(block.endsWith(DAILY_END)).toBe(true)
  })

  it('appends to a note without the block and keeps its text', () => {
    const result = applyDailyBlock('# Sonntag\n\nText\n', block)
    expect(result.ok && result.text).toBe(`# Sonntag\n\nText\n\n${block}\n`)
  })

  it('replaces an earlier block in place', () => {
    const first = applyDailyBlock('Vorher\n', renderDailyBlock([], ZONE, 'x'))
    if (!first.ok) throw new Error('first')
    const withText = `${first.text}Nachher\n`
    const second = applyDailyBlock(withText, block)
    expect(second.ok && second.text).toContain('Vorher')
    expect(second.ok && second.text).toContain('Nachher')
    expect(second.ok && second.text).toContain('Zuhause')
    expect(second.ok && second.text).not.toContain('Keine Aufenthalte')
  })

  it('leaves a note with broken markers alone', () => {
    expect(applyDailyBlock(`${DAILY_END}\n${DAILY_START}\n`, block).ok).toBe(false)
  })

  it('says so when there are no stays', () => {
    expect(renderDailyBlock([], ZONE, 'x')).toContain('Keine Aufenthalte erkannt')
  })
})

describe('day bounds', () => {
  it('finds 00:00 and 23:59 local time, also across a DST change', () => {
    expect(zoneParts(zoneDayBounds('2026-12-13', ZONE).startMs, ZONE)).toMatchObject({ date: '2026-12-13', time: '00:00' })
    expect(zoneParts(zoneDayBounds('2026-12-13', ZONE).endMs, ZONE)).toMatchObject({ date: '2026-12-13', time: '23:59' })
    // 2026-03-29: clocks go forward in Berlin.
    expect(zoneParts(zoneDayBounds('2026-03-29', ZONE).startMs, ZONE)).toMatchObject({ date: '2026-03-29', time: '00:00' })
    expect(zoneParts(zoneDayBounds('2026-03-29', ZONE).endMs, ZONE)).toMatchObject({ date: '2026-03-29', time: '23:59' })
  })
  it('adds days', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('the map block as YAML', () => {
  it('parses strictly, so the plugin keeps its tile servers and the marker descriptions', () => {
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, null)
    const text = result.ok ? result.text : ''
    const body = /```leaflet\n([\s\S]*?)\n```/.exec(text)?.[1] ?? ''
    // The plugin reads the block with a strict YAML parser; a repeated key makes it fall back to a line splitter.
    const params = parseYaml(body) as { tileServer: string[]; tileOverlay: string[]; marker: string[]; osmLayer: boolean }
    expect(params.osmLayer).toBe(false)
    expect(params.tileServer).toHaveLength(3)
    expect(params.tileServer[0]).toContain('|Straßenkarte')
    expect(params.tileOverlay).toHaveLength(1)
    expect(params.marker.length).toBeGreaterThan(1)
    expect(params.marker[0]).toMatch(/, #1 \d\d:\d\d /)
  })
})

describe('tracks of a way', () => {
  const path = [{ lat: 50.1, lon: 8.5 }, { lat: 50.15, lon: 8.55 }, { lat: 50.2, lon: 8.6 }]
  const withTrack: DaySegment[] = [
    SEGMENTS[0] as DaySegment,
    { ...(SEGMENTS[1] as DaySegment), path } as DaySegment,
    SEGMENTS[2] as DaySegment,
  ]

  it('links the track file in the map and shows start and end in the details', () => {
    const result = renderDayFile('2026-12-13', withTrack, STATS, ZONE, null, 'OwnTracks/2026/12/2026-12-13.geojson')
    expect(result.ok && result.text).toContain('geojson: [[OwnTracks/2026/12/2026-12-13.geojson]]')
    expect(result.ok && result.text).toContain('maxZoom: 17')
    expect(result.ok && result.text).toContain('|Satellit')
    expect(result.ok && result.text).toContain('tileOverlay:')
    expect(result.ok && result.text).toMatch(/4\.2 km · \[Start\]\(.*\) → \[Ziel\]\(/)
  })

  it('gives each way its own colour on the map and in the table', () => {
    const second: DaySegment = { type: 'leg', start: ms('2026-12-13T19:00:00Z'), end: ms('2026-12-13T19:30:00Z'), distanceM: 2000, path }
    const plain: DaySegment = { type: 'leg', start: ms('2026-12-13T20:00:00Z'), end: ms('2026-12-13T20:10:00Z'), distanceM: 500 }
    const segments = [...withTrack, second, plain]
    const colors = buildRoutes(segments, ZONE)?.features.map((f) => f.properties.stroke)
    expect(colors).toEqual(['#2563eb', '#dc2626'])
    const text = renderDayFile('2026-12-13', segments, STATS, ZONE, null, 'x.geojson')
    expect(text.ok && text.text).toContain('| 🔵 Weg | 20 Min |')
    expect(text.ok && text.text).toContain('| 🔴 Weg | 30 Min |')
    expect(text.ok && text.text).toContain('| Weg | 10 Min |')
    const noMap = renderDayFile('2026-12-13', segments, STATS, ZONE, null)
    expect(noMap.ok && noMap.text).not.toContain('🔵')
  })

  it('lists the points between start and end as numbered links, at most eight', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ lat: 50 + i / 100, lon: 8 + i / 100 }))
    const segments: DaySegment[] = [{ ...(SEGMENTS[1] as DaySegment), path: many } as DaySegment]
    const result = renderDayFile('2026-12-13', segments, STATS, ZONE, null, 'x.geojson')
    const text = result.ok ? result.text : ''
    expect(text).toMatch(/\[Start\]\(.*\) → Via \[1\]\(.*\) \[2\]\(.*\) → \[Ziel\]\(/)
    expect(text).not.toContain('[9](')
    expect(text).toContain('[8](')
  })

  it('leaves the geojson line out when no way has a track', () => {
    const result = renderDayFile('2026-12-13', SEGMENTS, STATS, ZONE, null, 'x.geojson')
    expect(result.ok && result.text).not.toContain('geojson:')
  })

  it('still draws a map for a day of only a way', () => {
    const only: DaySegment[] = [{ type: 'leg', start: ms('2026-12-13T07:00:00Z'), end: ms('2026-12-13T08:00:00Z'), distanceM: 5000, path }]
    const result = renderDayFile('2026-12-13', only, { km: 5, places: 0 }, ZONE, null, 'x.geojson')
    expect(result.ok && result.text).toContain('geojson: [[x.geojson]]')
    expect(result.ok && result.text).toContain('lat: 50.15000\nlong: 8.55000')
  })
})

describe('fitView', () => {
  it('centres on all points and zooms so they fit', () => {
    const view = fitView([{ lat: 50.1465, lon: 8.4937 }, { lat: 50.1316, lon: 8.564 }])
    expect(view?.lat).toBeCloseTo(50.139, 3)
    expect(view?.lon).toBeCloseTo(8.5289, 3)
    expect(view?.zoom).toBe(13)
  })

  it('opens one point at street level and a far trip zoomed out', () => {
    expect(fitView([{ lat: 50, lon: 8 }])?.zoom).toBe(15)
    expect(fitView([{ lat: 50, lon: 8 }, { lat: 52.5, lon: 13.4 }])?.zoom).toBe(6)
    expect(fitView([])).toBeNull()
  })
})
