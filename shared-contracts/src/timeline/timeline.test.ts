import { describe, it, expect } from 'vitest'
import {
  TimelineFormatError, TimelineDayUnreadableError,
  parseGoogleTimeline, parseGeo, parseDay, renderDay, emptyDay, mergeEntries, groupByDay, entryKey,
  sanitizeLabel, buildGeoJson, renderOverview, summarizeDay, toZoned, renderLeafletBlock,
  isRealDate, applyNames, needsName, placeKey, patchEntry, removeEntry, buildEntry, parseRow, localOf,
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

  it('refuses unknown data with the reason and what was found', () => {
    expect(() => parseGoogleTimeline({ a: 1 })).toThrow(TimelineFormatError)
    expect(() => parseGoogleTimeline({ a: 1 })).toThrow(/Gefunden: "a"/)
    expect(() => parseGoogleTimeline('x')).toThrow(/Gefunden: string/)
    const long = { ['k'.repeat(5000) + '\n']: 1 }
    let msg = ''
    try { parseGoogleTimeline(long) } catch (e) { msg = (e as Error).message }
    expect(msg.length).toBeLessThan(500)
    expect(msg).not.toContain('\n')
    expect(() => parseGoogleTimeline({ semanticSegments: 5 })).toThrow(/muss eine Liste sein/)
  })
})

describe('semanticSegments format', () => {
  const SEGMENTS = {
    semanticSegments: [
      { startTime: '2026-09-01T18:00:00.000+02:00', endTime: '2026-09-01T18:30:00.000+02:00', timelinePath: [{ point: '50.1°, 8.5°', time: 'x' }] },
      {
        startTime: '2026-09-01T18:35:21.164+02:00', endTime: '2026-09-01T18:55:53.158+02:00',
        startTimeTimezoneUtcOffsetMinutes: 120, endTimeTimezoneUtcOffsetMinutes: 120,
        activity: {
          start: { latLng: '50.135720°, 8.510418°' }, end: { latLng: '50.066458°, 8.491977°' },
          distanceMeters: '10435.09', topCandidate: { type: 'IN_PASSENGER_VEHICLE', probability: 0.9 },
        },
      },
      {
        startTime: '2026-09-01T18:55:53.158+02:00', endTime: '2026-09-01T18:58:10.855+02:00',
        visit: { hierarchyLevel: 0, topCandidate: { semanticType: 'INFERRED_HOME', placeLocation: { latLng: ' 50.066650°, 8.491090°' } } },
      },
    ],
    rawSignals: [],
  }

  it('reads visits and trips like the array format', () => {
    const r = parseGoogleTimeline(SEGMENTS)
    expect(r.ignored).toBe(1)
    expect(r.invalid).toEqual([])
    const [trip, visit] = r.entries
    expect(trip).toMatchObject({ kind: 'trip', mode: 'car', start: '2026-09-01T18:35:21+02:00', from: { lat: 50.13572, lon: 8.510418 } })
    expect(trip?.distanceM).toBeCloseTo(10435.09)
    expect(visit).toMatchObject({ kind: 'visit', semantic: 'home', point: { lat: 50.06665, lon: 8.49109 } })
  })

  it('gives the same day and key as the array format for one stay', () => {
    const old = parseGoogleTimeline([
      {
        startTime: '2026-09-01T23:50:10.000-04:00', endTime: '2026-09-02T01:10:00.000-04:00',
        visit: { topCandidate: { semanticType: 'Home', placeLocation: 'geo:40.7,-74.0' } },
      },
    ])
    const seg = parseGoogleTimeline({
      semanticSegments: [{
        startTime: '2026-09-01T23:50:10.000-04:00', endTime: '2026-09-02T01:10:00.000-04:00',
        visit: { topCandidate: { semanticType: 'HOME', placeLocation: { latLng: '40.7°, -74.0°' } } },
      }],
    })
    const a = old.entries[0]
    const b = seg.entries[0]
    if (!a || !b) throw new Error('no entry')
    expect(entryKey(b)).toBe(entryKey(a))
    expect([...groupByDay(seg.entries).keys()]).toEqual([...groupByDay(old.entries).keys()])
    expect([...groupByDay(seg.entries).keys()]).toEqual(['2026-09-01'])
    expect(mergeEntries(groupByDay(old.entries).get('2026-09-01') ?? [], seg.entries, []).added).toBe(0)
  })

  const SEG_STAY = {
    semanticSegments: [{
      startTime: '2026-09-01T18:55:53.158+02:00', endTime: '2026-09-01T19:30:00.000+02:00',
      visit: { topCandidate: { placeLocation: { latLng: '50.0°, 8.0°' } } },
    }],
  }

  it('keeps an edited row and does not revive a deleted entry when a segments file is merged', () => {
    const incoming = parseGoogleTimeline(SEG_STAY).entries
    const key = entryKey(incoming[0] as TimelineEntry)
    const edited: TimelineEntry = { ...(incoming[0] as TimelineEntry), name: 'Mein Ort', edited: true }
    const kept = mergeEntries([edited], incoming, [])
    expect(kept.added).toBe(0)
    expect(kept.entries).toEqual([edited])
    const dead = mergeEntries([], incoming, [key])
    expect(dead.added).toBe(0)
    expect(dead.entries).toEqual([])
  })

  it('maps work, train and subway types, numeric distance and a null visit', () => {
    const t = { startTime: '2026-09-01T10:00:00+02:00', endTime: '2026-09-01T11:00:00+02:00' }
    const trip = (type: string, distanceMeters: unknown) => ({
      ...t, activity: { start: { latLng: '1°, 2°' }, end: { latLng: '3°, 4°' }, distanceMeters, topCandidate: { type } },
    })
    const r = parseGoogleTimeline({
      semanticSegments: [
        { ...t, visit: { topCandidate: { semanticType: 'WORK', placeLocation: { latLng: '1°, 2°' } } } },
        { ...t, visit: { topCandidate: { semanticType: 'INFERRED_WORK', placeLocation: { latLng: '1°, 2°' } } } },
        trip('IN_TRAIN', 1500),
        trip('IN_SUBWAY', '20'),
        { ...t, visit: null },
      ],
    })
    expect(r.entries.map((e) => e.semantic ?? e.mode)).toEqual(['work', 'work', 'train', 'metro'])
    expect(r.entries[2]?.distanceM).toBe(1500)
    expect(r.invalid).toEqual([{ row: 5, reason: 'visit oder activity ist kein Objekt' }])
  })

  it('uses the offset minutes when the time text has none', () => {
    const r = parseGoogleTimeline({
      semanticSegments: [{
        startTime: '2026-09-01T22:30:00Z', endTime: '2026-09-01T23:00:00Z',
        startTimeTimezoneUtcOffsetMinutes: 120, endTimeTimezoneUtcOffsetMinutes: 120,
        visit: { topCandidate: { placeLocation: { latLng: '1°, 2°' } } },
      }],
    })
    expect(r.entries[0]?.start).toBe('2026-09-02T00:30:00+02:00')
  })

  it('collects broken segments with a reason', () => {
    const r = parseGoogleTimeline({
      semanticSegments: [
        7,
        { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T11:00:00Z' },
        { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T11:00:00Z', visit: { topCandidate: { placeLocation: { latLng: 'oops' } } } },
        { startTime: '2026-09-01T10:00:00Z', endTime: '2026-09-01T11:00:00Z', activity: { start: { latLng: '1°, 2°' } } },
      ],
    })
    expect(r.entries).toEqual([])
    expect(r.invalid.map((i) => i.row)).toEqual([1, 2, 3, 4])
    expect(r.invalid[2]?.reason).toContain('latLng')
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

describe('naming places', () => {
  function day() {
    const d = emptyDay('2026-09-01')
    d.entries = sample()
    return renderDay(d)
  }

  it('names only stays that want a name, never home or work', () => {
    const entries = parseDay(day()).entries
    const names: string[] = []
    const changed = applyNames(entries, (k) => { names.push(k); return 'Café Luise (Hauptstr. 1, Frankfurt)' })
    expect(changed).toBe(1)
    expect(names).toEqual([placeKey({ lat: 50.06665, lon: 8.49109 })])
    expect(entries.find((e) => e.semantic === 'home')?.name).toBe('')
  })

  it('writes the name, keeps the row unmarked and survives a read', () => {
    const parsed = parseDay(day())
    applyNames(parsed.entries, () => 'Café Luise')
    const md = renderDay(parsed)
    expect(md).toContain('| 📍 Café Luise |')
    expect(md).not.toContain('Café Luise ✎')
    expect(renderDay(parseDay(md))).toBe(md)
    expect(parseDay(md).entries.some((e) => needsName(e))).toBe(false)
  })

  it('does not rename a row a person changed or a place without an answer', () => {
    const parsed = parseDay(day().replace('📍 Ort', '📍 Bei Oma ✎'))
    expect(applyNames(parsed.entries, () => 'Anderer Name')).toBe(0)
    const fresh = parseDay(day())
    expect(applyNames(fresh.entries, () => undefined)).toBe(0)
  })

  it('cleans a name that would break the file', () => {
    const parsed = parseDay(day())
    applyNames(parsed.entries, () => 'Laden | <!--tl:v,x--> [x](y)')
    expect(parseDay(renderDay(parsed)).entries).toHaveLength(3)
  })
})

describe('editing a day', () => {
  function entries() {
    const d = emptyDay('2026-09-01')
    d.entries = sample()
    return parseDay(renderDay(d))
  }

  it('changes the name of a stay and marks the row', () => {
    const parsed = entries()
    const visit = parsed.entries.find((e) => e.kind === 'visit' && e.semantic === 'other')
    expect(patchEntry(visit as TimelineEntry, { name: 'Bei Oma' })).toBe(true)
    const md = renderDay(parsed)
    expect(md).toContain('📍 Bei Oma ✎')
    expect(parseDay(md).entries.find((e) => e.name === 'Bei Oma')?.edited).toBe(true)
  })

  it('moves a stay to another point', () => {
    const parsed = entries()
    const visit = parsed.entries.find((e) => e.kind === 'visit' && e.semantic === 'other') as TimelineEntry
    patchEntry(visit, { point: { lat: 48.1, lon: 11.5 } })
    expect(renderDay(parsed)).toContain('marker: default, 48.100000, 11.500000')
  })

  it('changes the means of transport of a trip', () => {
    const parsed = entries()
    const trip = parsed.entries.find((e) => e.kind === 'trip') as TimelineEntry
    expect(patchEntry(trip, { mode: 'train' })).toBe(true)
    expect(renderDay(parsed)).toContain('🚆 Zug ✎')
  })

  it('refuses a patch that does not fit the entry', () => {
    const parsed = entries()
    const trip = parsed.entries.find((e) => e.kind === 'trip') as TimelineEntry
    const visit = parsed.entries.find((e) => e.kind === 'visit') as TimelineEntry
    expect(patchEntry(trip, { name: 'x' })).toBe(false)
    expect(patchEntry(visit, { mode: 'car' })).toBe(false)
    expect(trip.edited).toBe(false)
  })

  it('refuses a name for home or work instead of silently dropping it', () => {
    const parsed = entries()
    const home = parsed.entries.find((e) => e.semantic === 'home') as TimelineEntry
    expect(patchEntry(home, { name: 'Bei Oma' })).toBe(false)
    expect(home.edited).toBe(false)
  })

  it('removes an entry and leaves a tombstone an import respects', () => {
    const parsed = entries()
    const trip = parsed.entries.find((e) => e.kind === 'trip') as TimelineEntry
    const key = entryKey(trip)
    expect(removeEntry(parsed, key)).toBe(true)
    expect(removeEntry(parsed, key)).toBe(false)
    const md = renderDay(parsed)
    expect(md).toContain(`<!--tl:deleted ${key}-->`)
    const again = parseDay(md)
    expect(again.entries).toHaveLength(2)
    expect(mergeEntries(again.entries, sample(), again.tombstones).added).toBe(0)
  })

  it('a deleted stay stays deleted when a re-export shifts its times (same place, 50% overlap)', () => {
    const visit = (start: string, end: string): TimelineEntry => parseGoogleTimeline([{
      startTime: start, endTime: end,
      visit: { topCandidate: { semanticType: 'Unknown', placeID: 'p', placeLocation: 'geo:50.0,8.0' } },
    }]).entries[0] as TimelineEntry
    const day = emptyDay('2026-09-01')
    day.entries.push(visit('2026-09-01T10:00:00.000+02:00', '2026-09-01T11:00:00.000+02:00'))
    expect(removeEntry(day, entryKey(day.entries[0] as TimelineEntry))).toBe(true)
    const back = parseDay(renderDay(day))
    expect(back.tombstones[0]).toMatch(/^v,2026-09-01T10:00,\d+,\d+,50\.0000,8\.0000$/)
    // shifted start, same stay: still deleted
    expect(mergeEntries(back.entries, [visit('2026-09-01T10:10:00.000+02:00', '2026-09-01T11:05:00.000+02:00')], back.tombstones).added).toBe(0)
    // a second, separate visit at the same place later that day comes in
    expect(mergeEntries(back.entries, [visit('2026-09-01T15:00:00.000+02:00', '2026-09-01T16:00:00.000+02:00')], back.tombstones).added).toBe(1)
    // same time, other place: comes in
    const other = visit('2026-09-01T10:10:00.000+02:00', '2026-09-01T11:00:00.000+02:00')
    other.point = { lat: 51, lon: 9 }
    expect(mergeEntries(back.entries, [other], back.tombstones).added).toBe(1)
  })

  it('an old tombstone (key only) still matches by exact key and nothing else', () => {
    const v = sample().find((e) => e.kind === 'visit') as TimelineEntry
    const old = [entryKey(v)]
    expect(mergeEntries([], [v], old).added).toBe(0)
    const shifted = { ...v, start: v.start.replace(/T\d\d:\d\d/, 'T23:59'), startMs: v.startMs + 600000, endMs: v.endMs + 600000 }
    expect(entryKey(shifted)).not.toBe(entryKey(v))
    expect(mergeEntries([], [shifted], old).added).toBe(1)
    expect(parseDay(renderDay({ ...emptyDay('2026-09-01'), tombstones: old })).tombstones).toEqual(old)
  })

  it.each([
    ['too few parts', 'v,2026-09-01T10:00,1,2,50.0000'],
    ['too many parts', 'v,2026-09-01T10:00,1,2,50.0000,8.0000,9'],
    ['a trip with parts', 't,2026-09-01T10:00,1,2,50.0000,8.0000'],
    ['not a number', 'v,2026-09-01T10:00,abc,2,50.0000,8.0000'],
    ['empty numbers', 'v,2026-09-01T10:00,,,50.0000,8.0000'],
    ['end before start', 'v,2026-09-01T10:00,5,2,50.0000,8.0000'],
  ])('a malformed tombstone (%s) matches only its exact key and survives a round trip', (_name, line) => {
    const day = parseDay(renderDay({ ...emptyDay('2026-09-01'), tombstones: [line] }))
    expect(day.tombstones).toEqual([line])
    const v = sample().find((e) => e.kind === 'visit') as TimelineEntry
    expect(() => mergeEntries([], [v], day.tombstones)).not.toThrow()
    expect(mergeEntries([], [v], day.tombstones).added).toBe(1)
  })

  it('builds an entry typed by hand', () => {
    const visit = buildEntry('2026-09-01', { kind: 'visit', startTime: '08:00', endTime: '09:30', name: 'Frühstück', point: { lat: 50, lon: 8 } })
    expect(typeof visit).toBe('object')
    const parsed = entries()
    parsed.entries.push(visit as TimelineEntry)
    const md = renderDay(parsed)
    expect(md).toContain('| 08:00–09:30 | 📍 Frühstück ✎ | 1 Std 30 Min |')
    expect(parseDay(md).entries.some((e) => e.name === 'Frühstück' && e.edited)).toBe(true)
  })

  it('builds a trip over midnight and says why bad data does not work', () => {
    const trip = buildEntry('2026-09-01', {
      kind: 'trip', startTime: '23:00', endTime: '01:00', endNextDay: true, mode: 'bus', from: { lat: 1, lon: 2 }, to: { lat: 3, lon: 4 }, distanceM: 5000,
    }) as TimelineEntry
    expect(trip.endMs - trip.startMs).toBe(2 * 3600000)
    expect(buildEntry('2026-09-01', { kind: 'visit', startTime: '8:00', endTime: '09:00', point: { lat: 1, lon: 2 } })).toMatch(/HH:mm/)
    expect(buildEntry('2026-09-01', { kind: 'visit', startTime: '10:00', endTime: '09:00', point: { lat: 1, lon: 2 } })).toMatch(/Ende/)
    expect(buildEntry('2026-09-01', { kind: 'visit', startTime: '08:00', endTime: '09:00' })).toMatch(/Ort/)
    expect(buildEntry('2026-09-01', { kind: 'trip', startTime: '08:00', endTime: '09:00' })).toMatch(/Start und Ziel/)
  })
})

describe('real dates and longer stays', () => {
  it('knows which dates exist', () => {
    expect(isRealDate('2026-02-28')).toBe(true)
    expect(isRealDate('2028-02-29')).toBe(true)
    for (const bad of ['2026-02-29', '2026-99-99', '2026-9-1', '', 'x']) expect(isRealDate(bad)).toBe(false)
  })

  it('refuses a day file whose date does not exist instead of failing later', () => {
    const md = '---\ntimeline: true\ndate: 2026-99-99\n---\n| Zeit | Was | Dauer | Details |\n|---|---|---:|---|\n| 08:00–09:00 | Hand | 1 Std | |\n'
    expect(() => parseDay(md)).toThrow(TimelineDayUnreadableError)
  })

  it('refuses to build an entry for a date that does not exist', () => {
    expect(buildEntry('2026-99-99', { kind: 'visit', startTime: '08:00', endTime: '09:00', point: { lat: 1, lon: 2 } })).toMatch(/Datum/)
  })

  it('counts a stay that a later export made longer as the one already there', () => {
    const [, visit] = sample() as [TimelineEntry, TimelineEntry]
    const longer: TimelineEntry = { ...visit, endMs: visit.startMs + 6 * 3600000 }
    expect(mergeEntries([visit], [longer]).added).toBe(0)
    expect(mergeEntries([longer], [visit]).added).toBe(0)
    const zero: TimelineEntry = { ...visit, startMs: visit.startMs + 10000, endMs: visit.startMs + 10000 }
    expect(mergeEntries([visit], [zero]).added).toBe(0)
  })
})

describe('parseRow on hostile input', () => {
  it('stays fast on a long run of digits without " km"', () => {
    const line = `| 08:00 | 🚗 Auto | 10 min | ${'0'.repeat(50000)} |`
    const t0 = Date.now()
    parseRow(line, '2026-09-01')
    expect(Date.now() - t0).toBeLessThan(500)
  })
})

describe('own offset per entry', () => {
  it('localOf reads a time in the offset it carries, and falls back to Berlin without one', () => {
    const ms = Date.parse('2026-09-01T20:00:00-04:00')
    expect(localOf('2026-09-01T20:00:00.000-04:00', ms)).toMatchObject({ date: '2026-09-01', time: '20:00', iso: '2026-09-01T20:00:00-04:00' })
    expect(localOf('2026-09-02T00:00:00Z', ms)).toMatchObject({ date: '2026-09-02', time: '02:00' })
  })

  it('a day file still reads when its table header is in another language', () => {
    const md = renderDay(emptyDay('2026-09-01')).replace('| Zeit | Was | Dauer | Details |', '| Time | What | Duration | Details |')
    expect(() => parseDay(md, '2026-09-01')).not.toThrow()
  })
})
