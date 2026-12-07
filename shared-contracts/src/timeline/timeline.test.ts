import { describe, it, expect } from 'vitest'
import {
  TimelineFormatError, TimelineDayUnreadableError,
  parseGoogleTimeline, parseGeo, parseDay, renderDay, emptyDay, mergeEntries, groupByDay, entryKey,
  sanitizeLabel, buildGeoJson, renderOverview, summarizeDay, toZoned, renderLeafletBlock,
} from './index.js'
import type { TimelineEntry } from './index.js'

const SAMPLE = [
  {
    startTime: '2026-09-01T18:35:21.164+02:00', endTime: '2026-09-01T18:55:53.158+02:00',
    activity: {
      start: 'geo:50.135720,8.510418', end: 'geo:50.066458,8.491977', distanceMeters: '10435.09',
      topCandidate: { type: 'in passenger vehicle', probability: '0.95' },
    },
  },
  {
    startTime: '2026-09-01T18:55:53.158+02:00', endTime: '2026-09-01T18:58:10.855+02:00',
    visit: { topCandidate: { semanticType: 'Unknown', placeID: 'a', placeLocation: 'geo:50.066650,8.491090' } },
  },
  {
    startTime: '2026-09-01T19:00:00.000+02:00', endTime: '2026-09-02T07:00:00.000+02:00',
    visit: { topCandidate: { semanticType: 'Home', placeID: 'h', placeLocation: 'geo:50.1464,8.4936' } },
  },
  { startTime: '2026-09-01T16:00:00.000Z', endTime: '2026-09-01T18:00:00.000Z', timelinePath: [{ point: 'geo:1,2' }] },
]

function sample(): TimelineEntry[] {
  return parseGoogleTimeline(SAMPLE).entries
}

describe('toZoned', () => {
  it('uses summer and winter offset of Berlin', () => {
    expect(toZoned(Date.parse('2026-09-01T16:35:21Z')).iso).toBe('2026-09-01T18:35:21+02:00')
    expect(toZoned(Date.parse('2026-12-01T16:35:00Z')).iso).toBe('2026-12-01T17:35:00+01:00')
  })
  it('gives the weekday (Monday = 0)', () => {
    expect(toZoned(Date.parse('2026-09-01T10:00:00Z')).weekday).toBe(1)
  })
})

describe('parseGeo', () => {
  it('reads valid points and rejects the rest', () => {
    expect(parseGeo('geo:50.1,8.4')).toEqual({ lat: 50.1, lon: 8.4 })
    expect(parseGeo('geo:91,0')).toBeNull()
    expect(parseGeo('geo:x,y')).toBeNull()
    expect(parseGeo(5)).toBeNull()
  })
})

describe('parseGoogleTimeline', () => {
  it('reads visits and trips and skips raw paths', () => {
    const r = parseGoogleTimeline(SAMPLE)
    expect(r.entries.map((e) => e.kind)).toEqual(['trip', 'visit', 'visit'])
    expect(r.ignored).toBe(1)
    expect(r.invalid).toEqual([])
    const trip = r.entries[0] as TimelineEntry
    expect(trip.mode).toBe('car')
    expect(trip.distanceM).toBeCloseTo(10435.09)
    expect(r.entries[2]?.semantic).toBe('home')
  })

  it('collects unusable rows with a reason and keeps going', () => {
    const r = parseGoogleTimeline([
      null,
      { startTime: 'x', endTime: 'y', visit: {} },
      { startTime: '2026-09-01T10:00:00Z' },
      { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T09:00:00Z', visit: {} },
      { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T11:00:00Z' },
      { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T11:00:00Z', visit: { topCandidate: {} } },
      SAMPLE[1],
    ])
    expect(r.entries).toHaveLength(1)
    expect(r.invalid.map((i) => i.row)).toEqual([1, 2, 3, 4, 5, 6])
    expect(r.invalid[2]?.reason).toContain('endTime')
  })

  it('refuses data that is not a list and the new segments format', () => {
    expect(() => parseGoogleTimeline({ a: 1 })).toThrow(TimelineFormatError)
    expect(() => parseGoogleTimeline({ semanticSegments: [] })).toThrow(/semanticSegments/)
  })
})

describe('day file', () => {
  it('writes a day with a table, a map and totals', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample().filter((e) => e.start.startsWith('2026-09-01'))
    const md = renderDay(day)
    expect(md).toContain('timeline: true')
    expect(md).toContain('km: 10.4')
    expect(md).toContain('places: 2')
    expect(md).toContain('# Di, 01.09.2026')
    expect(md).toContain('| 18:35–18:55 | 🚗 Auto | 20 Min |')
    expect(md).toContain('🏠 Zuhause')
    expect(md).toContain('19:00–02.09. 07:00')
    expect(md).toContain('```leaflet\nid: timeline-2026-09-01')
    expect(md).toContain('marker: default, 50.066650, 8.491090, , 18:55 Ort')
  })

  it('reads back what it wrote and writes the same text again', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample()
    const md = renderDay(day, 'Timeline/2026/09/2026-09-01.geojson')
    const back = parseDay(md)
    expect(back.entries).toHaveLength(3)
    expect(renderDay(back, 'Timeline/2026/09/2026-09-01.geojson')).toBe(md)
  })

  it('keeps text outside the managed parts and other frontmatter', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample()
    const md = renderDay(day)
      .replace('places: 2\n', 'places: 2\ntags: [reise]\n')
      .replace('# Di, 01.09.2026', '# Di, 01.09.2026\n\nMein Satz oben.')
      + '\nMeine Notiz unten.\n'
    const back = parseDay(md)
    expect(back.extraFrontmatter).toEqual(['tags: [reise]'])
    const again = renderDay(back)
    expect(again).toContain('tags: [reise]')
    expect(again).toContain('Mein Satz oben.')
    expect(again).toContain('Meine Notiz unten.')
    expect(again.match(/```leaflet/g)).toHaveLength(1)
  })

  it('leaves another leaflet block alone', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample()
    const other = '```leaflet\nid: mein-ziel\nlat: 1\nlong: 2\n```\n'
    const md = `${renderDay(day)}\n${other}`
    const again = renderDay(parseDay(md))
    expect(again).toContain('id: mein-ziel')
    expect(again.match(/```leaflet/g)).toHaveLength(2)
  })

  it('treats a row typed by hand as edited and keeps it as written', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample()
    const md = renderDay(day).replace(
      '|---|---|---:|---|\n',
      '|---|---|---:|---|\n| 08:00–09:00 | Frühstück bei Oma | 1 Std | |\n',
    )
    const back = parseDay(md)
    const manual = back.entries.find((e) => e.raw?.includes('Oma'))
    expect(manual?.edited).toBe(true)
    expect(renderDay(back)).toContain('| 08:00–09:00 | Frühstück bei Oma | 1 Std | |')
  })

  it('refuses a file it cannot read, without guessing', () => {
    expect(() => parseDay('# Nur Text')).toThrow(TimelineDayUnreadableError)
    expect(() => parseDay('---\ntitle: x\n---\n| Zeit | Was | Dauer | Details |\n')).toThrow(/timeline: true/)
    expect(() => parseDay('---\ntimeline: true\ndate: 2026-09-01\n---\nkeine Tabelle')).toThrow(/Tabelle/)
    expect(() => parseDay('---\ntimeline: true\ndate: kaputt\n---\n| Zeit | Was | Dauer | Details |\n')).toThrow(/Datum/)
  })

  it('gives a day read back the same kilometers (rows show tenths)', () => {
    const [trip] = sample() as [TimelineEntry]
    const trips = [0, 1, 2].map((i) => ({
      ...trip, distanceM: 1049, startMs: trip.startMs + i * 3600000, endMs: trip.endMs + i * 3600000,
      start: toZoned(trip.startMs + i * 3600000).iso, end: toZoned(trip.endMs + i * 3600000).iso,
    }))
    const day = emptyDay('2026-09-01')
    day.entries = trips
    const md = renderDay(day)
    expect(renderDay(parseDay(md))).toBe(md)
  })

  it('reads CRLF files', () => {
    const day = emptyDay('2026-09-01')
    day.entries = sample()
    expect(parseDay(renderDay(day).replace(/\n/g, '\r\n')).entries).toHaveLength(3)
  })

  it('renders no map without anything to draw', () => {
    expect(renderLeafletBlock('2026-09-01', [])).toBe('')
  })
})

describe('mergeEntries', () => {
  it('adds new entries and sorts them by time', () => {
    const [trip, visit] = sample() as [TimelineEntry, TimelineEntry]
    const r = mergeEntries([visit], [trip])
    expect(r.added).toBe(1)
    expect(r.entries.map((e) => e.kind)).toEqual(['trip', 'visit'])
  })

  it('importing the same export twice changes nothing', () => {
    const day = emptyDay('2026-09-01')
    const first = mergeEntries(day.entries, sample())
    day.entries = first.entries
    const md = renderDay(day)
    const second = mergeEntries(parseDay(md).entries, sample())
    expect(second.added).toBe(0)
    expect(second.skipped).toBe(3)
    day.entries = second.entries
    expect(renderDay(parseDay(md))).toBe(md)
  })

  it('skips an entry that a shifted re-export overlaps by half or more', () => {
    const [, visit] = sample() as [TimelineEntry, TimelineEntry]
    const shifted: TimelineEntry = {
      ...visit,
      startMs: visit.startMs + 30000,
      endMs: visit.endMs + 30000,
    }
    expect(mergeEntries([visit], [shifted]).added).toBe(0)
    const far: TimelineEntry = { ...visit, startMs: visit.endMs + 3600000, endMs: visit.endMs + 7200000 }
    expect(mergeEntries([visit], [far]).added).toBe(1)
  })

  it('does not mix kinds', () => {
    const [trip] = sample() as [TimelineEntry]
    const visit: TimelineEntry = { ...trip, kind: 'visit' }
    expect(mergeEntries([visit], [trip]).added).toBe(1)
  })

  it('never brings back an entry that was deleted by hand', () => {
    const [trip] = sample() as [TimelineEntry]
    expect(mergeEntries([], [trip], [entryKey(trip)]).added).toBe(0)
  })

  it('keeps an edited entry untouched even when the export differs', () => {
    const [, visit] = sample() as [TimelineEntry, TimelineEntry]
    const day = emptyDay('2026-09-01')
    day.entries = [visit]
    const md = renderDay(day).replace('📍 Ort', '📍 Bei Oma ✎')
    const existing = parseDay(md).entries
    const r = mergeEntries(existing, [{ ...visit, name: 'Anderer Name' }])
    expect(r.added).toBe(0)
    expect(r.entries[0]?.name).toBe('Bei Oma')
    expect(r.entries[0]?.edited).toBe(true)
  })
})

describe('groupByDay', () => {
  it('assigns an entry that crosses midnight to the day it starts', () => {
    const g = groupByDay(sample())
    expect([...g.keys()]).toEqual(['2026-09-01'])
    expect(g.get('2026-09-01')).toHaveLength(3)
  })
})

describe('sanitizeLabel', () => {
  it('removes what could break a table, a link or a comment', () => {
    expect(sanitizeLabel('A|B\n[x](y) <!-- z --> `c`')).toBe('A B (x)(y) !-- z -- c')
    expect(sanitizeLabel('x'.repeat(500))).toHaveLength(120)
  })

  it('cannot close the row comment from a place name', () => {
    const [, visit] = sample() as [TimelineEntry, TimelineEntry]
    const day = emptyDay('2026-09-01')
    day.entries = [{ ...visit, name: sanitizeLabel('Laden --> | <!--tl:v,2000-01-01T00:00,2000-01-01T00:01-->') }]
    expect(parseDay(renderDay(day)).entries).toHaveLength(1)
  })
})

describe('geojson and overview', () => {
  it('draws one line per trip', () => {
    const g = buildGeoJson(sample())
    expect(g?.features).toHaveLength(1)
    expect(g?.features[0]?.geometry.coordinates[0]).toEqual([8.510418, 50.13572])
    expect(buildGeoJson([])).toBeNull()
  })

  it('summarizes days', () => {
    const s = summarizeDay('2026-09-01', sample())
    expect(s.km).toBeCloseTo(10.435, 2)
    expect(s.places).toBe(2)
    const md = renderOverview([s], (d) => `Timeline/${d}`)
    expect(md).toContain('Zeitraum: **01.09.2026** bis **01.09.2026**')
    expect(md).toContain('| 🚗 Auto | 10.4 km |')
    expect(md).toContain('[[Timeline/2026-09-01|Di, 01.09.2026]]')
    expect(renderOverview([], (d) => d)).toContain('Noch keine Tage')
  })
})
