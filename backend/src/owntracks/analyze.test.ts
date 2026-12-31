import { describe, expect, it } from 'vitest'
import { analyzeDay, frameDay, haversineM, lastPointOf } from './analyze.js'
import type { OwnTracksPoint, Stay } from './types.js'

const T0 = Date.parse('2026-12-13T08:00:00Z') / 1000
const MIN = 10 * 60_000

/** A point `minutes` after 08:00 UTC at the given place. */
const at = (minutes: number, lat: number, lon: number, regions?: string[]): OwnTracksPoint => ({
  tst: T0 + minutes * 60, lat, lon, device: 'd', ...(regions ? { regions } : {}),
})

describe('haversineM', () => {
  it('is zero for the same point and about 111 km per degree of latitude', () => {
    expect(haversineM(50, 8, 50, 8)).toBe(0)
    expect(haversineM(50, 8, 51, 8)).toBeGreaterThan(111_000)
    expect(haversineM(50, 8, 51, 8)).toBeLessThan(111_400)
  })
})

describe('analyzeDay', () => {
  it('returns nothing for no points', () => {
    expect(analyzeDay([], MIN)).toEqual({ segments: [], km: 0, places: 0 })
  })

  it('makes one stay of points that stay close together and last long enough', () => {
    const result = analyzeDay([at(0, 50.1, 8.5), at(5, 50.1001, 8.5001), at(30, 50.1, 8.5)], MIN)
    expect(result.places).toBe(1)
    expect(result.segments).toHaveLength(1)
    const stay = result.segments[0] as Stay
    expect(stay.type).toBe('stay')
    expect(stay.start).toBe(T0 * 1000)
    expect(stay.end).toBe((T0 + 30 * 60) * 1000)
  })

  it('does not count a pause shorter than the minimum', () => {
    const result = analyzeDay([at(0, 50.1, 8.5), at(5, 50.1, 8.5)], MIN)
    expect(result.places).toBe(0)
    expect(result.segments.every((s) => s.type === 'leg')).toBe(true)
  })

  it('puts a leg with a length between two stays', () => {
    const result = analyzeDay(
      [at(0, 50.1, 8.5), at(30, 50.1, 8.5), at(40, 50.12, 8.52), at(50, 50.14, 8.54), at(60, 50.16, 8.56), at(90, 50.16, 8.56)],
      MIN,
    )
    expect(result.segments.map((s) => s.type)).toEqual(['stay', 'leg', 'stay'])
    const leg = result.segments[1]
    expect(leg?.type === 'leg' && leg.distanceM).toBeGreaterThan(5_000)
    expect(result.places).toBe(2)
    expect(result.km).toBeGreaterThan(5)
  })

  it('names a stay after the region most of its points carry', () => {
    const result = analyzeDay([at(0, 50.1, 8.5, ['Zuhause']), at(20, 50.1, 8.5, ['Zuhause']), at(40, 50.1, 8.5)], MIN)
    expect((result.segments[0] as Stay).name).toBe('Zuhause')
  })

  it('leaves the name empty when no region is known', () => {
    const result = analyzeDay([at(0, 50.1, 8.5), at(40, 50.1, 8.5)], MIN)
    expect((result.segments[0] as Stay).name).toBeUndefined()
  })

  it('ignores a jump faster than 200 km/h when it measures the way', () => {
    const result = analyzeDay(
      [at(0, 50.1, 8.5), at(30, 50.1, 8.5), at(31, 51.5, 9.9), at(32, 50.12, 8.52), at(60, 50.2, 8.6), at(100, 50.2, 8.6)],
      MIN,
    )
    expect(result.km).toBeLessThan(40)
  })

  it('does not depend on the order or on duplicates', () => {
    const points = [at(0, 50.1, 8.5), at(30, 50.1, 8.5), at(60, 50.3, 8.7), at(90, 50.3, 8.7)]
    const a = analyzeDay(points, MIN)
    const b = analyzeDay([...points, ...points].reverse(), MIN)
    expect(b).toEqual(a)
  })

  it('starts the day with a leg when the first points are travel', () => {
    const result = analyzeDay([at(0, 50.0, 8.4), at(5, 50.02, 8.42), at(15, 50.1, 8.5), at(60, 50.1, 8.5)], MIN)
    expect(result.segments[0]?.type).toBe('leg')
    expect(result.segments[result.segments.length - 1]?.type).toBe('stay')
  })
})

describe('analyzeDay — review cases', () => {
  const p = (tst: number, lat: number, lon: number, device = 'ph') => ({ tst, lat, lon, device })
  const MIN = 10 * 60_000

  it('uses only the device with the most points', () => {
    const pts = [0, 1, 2, 3, 4].map((i) => p(i * 600, 52.5, 13.4)).concat([p(300, 48.1, 11.5, 'tab')])
    const r = analyzeDay(pts, MIN)
    expect(r.places).toBe(1)
  })

  it('does not split a stay at a single GPS outlier', () => {
    const pts = [0, 1, 2, 3, 4].map((i) => p(i * 600, 52.5, 13.4))
    pts[2] = p(1200, 52.5025, 13.4)
    expect(analyzeDay(pts, MIN).places).toBe(1)
  })

  it('counts a single long hop between two stays', () => {
    const a = [0, 1].map((i) => p(i * 600, 52.52, 13.4))
    const b = [0, 1].map((i) => p(10_000 + i * 600, 48.14, 11.58))
    const r = analyzeDay([...a, ...b], MIN)
    expect(r.km).toBeGreaterThan(400)
  })

  it('writes no leg for a lone stray point', () => {
    const r = analyzeDay([p(0, 1, 1), p(100, 52.5, 13.4), p(1000, 52.5, 13.4)], MIN)
    expect(r.segments.filter((s) => s.type === 'leg' && s.distanceM === 0)).toHaveLength(0)
  })
})

describe('analyzeDay: way points', () => {
  it('keeps the points of a way, with the edges of both stays', () => {
    const result = analyzeDay([at(0, 50.1, 8.5), at(30, 50.1, 8.5), at(35, 50.12, 8.52), at(40, 50.14, 8.54), at(60, 50.2, 8.6), at(90, 50.2, 8.6)], MIN)
    const leg = result.segments.find((s) => s.type === 'leg')
    expect(leg?.type === 'leg' && leg.path?.length).toBe(4)
    expect(leg?.type === 'leg' && leg.path?.[0]).toEqual({ lat: 50.1, lon: 8.5 })
    expect(leg?.type === 'leg' && leg.path?.[3]).toEqual({ lat: 50.2, lon: 8.6 })
  })

  it('thins a long way but keeps its first and last point', () => {
    const pts: OwnTracksPoint[] = [at(0, 50.1, 8.5), at(30, 50.1, 8.5)]
    for (let i = 0; i < 500; i++) pts.push(at(31 + i * 0.01, 50.1 + (i + 1) * 0.001, 8.5))
    pts.push(at(40, 51.5, 8.5), at(80, 51.5, 8.5))
    const leg = analyzeDay(pts, MIN).segments.find((s) => s.type === 'leg')
    expect(leg?.type === 'leg' && leg.path?.length).toBe(200)
    expect(leg?.type === 'leg' && leg.path?.[0]).toEqual({ lat: 50.1, lon: 8.5 })
    expect(leg?.type === 'leg' && leg.path?.[199]).toEqual({ lat: 51.5, lon: 8.5 })
  })
})

describe('lastPointOf', () => {
  it('is the latest point of the main device, or null', () => {
    expect(lastPointOf([])).toBeNull()
    expect(lastPointOf([at(0, 1, 1), at(9, 2, 2), at(5, 3, 3)])?.lat).toBe(2)
  })
})

describe('frameDay', () => {
  const DAY_START = (T0 - 8 * 3600) * 1000 // 00:00 UTC
  const DAY_END = DAY_START + 86_400_000 - 60_000
  const before = { ...at(-600, 50.0, 8.4, ['Zuhause']), tst: DAY_START / 1000 - 3600 }

  it('leaves an empty day alone', () => {
    const empty = { segments: [], km: 0, places: 0 }
    expect(frameDay(empty, { dayStartMs: DAY_START, dayEndMs: DAY_END, before, last: null })).toBe(empty)
  })

  it('puts the place of the night before a day that starts on the way', () => {
    const a = analyzeDay([at(0, 50.1, 8.5), at(10, 50.2, 8.6), at(20, 50.3, 8.7)], MIN)
    const framed = frameDay(a, { dayStartMs: DAY_START, dayEndMs: null, before, last: lastPointOf([at(20, 50.3, 8.7)]) })
    const first = framed.segments[0] as Stay
    expect(first).toMatchObject({ type: 'stay', start: DAY_START, name: 'Zuhause' })
    expect(first.end).toBe(framed.segments[1]?.start)
    const leg = framed.segments[1]
    expect(leg?.type === 'leg' && leg.path?.[0]).toEqual({ lat: 50.0, lon: 8.4 })
    expect(framed.places).toBe(a.places + 1)
  })

  it('stretches a stay at the same place back to the start of the day', () => {
    const a = analyzeDay([at(0, 50.0, 8.4), at(40, 50.0, 8.4)], MIN)
    const framed = frameDay(a, { dayStartMs: DAY_START, dayEndMs: null, before, last: null })
    expect(framed.segments).toHaveLength(1)
    expect(framed.segments[0]?.start).toBe(DAY_START)
    expect(framed.places).toBe(1)
  })

  it('does not stretch a stay that is somewhere else, but adds the place before it', () => {
    const a = analyzeDay([at(0, 50.5, 8.9), at(40, 50.5, 8.9)], MIN)
    const framed = frameDay(a, { dayStartMs: DAY_START, dayEndMs: null, before, last: null })
    expect(framed.segments.map((s) => s.type)).toEqual(['stay', 'stay'])
    expect(framed.segments[1]?.start).toBe(a.segments[0]?.start)
  })

  it('does nothing at the start without a known place before', () => {
    const a = analyzeDay([at(0, 50.5, 8.9), at(40, 50.5, 8.9)], MIN)
    expect(frameDay(a, { dayStartMs: DAY_START, dayEndMs: null, before: null, last: null }).segments).toEqual(a.segments)
  })

  it('runs the last stay on to the end of a finished day, not of today', () => {
    const a = analyzeDay([at(0, 50.0, 8.4), at(40, 50.0, 8.4)], MIN)
    expect(frameDay(a, { dayStartMs: DAY_START, dayEndMs: DAY_END, before: null, last: null }).segments[0]?.end).toBe(DAY_END)
    expect(frameDay(a, { dayStartMs: DAY_START, dayEndMs: null, before: null, last: null }).segments[0]?.end).toBe((T0 + 40 * 60) * 1000)
  })

  it('adds a place at the last position when a finished day ends on the way', () => {
    const pts = [at(0, 50.1, 8.5), at(10, 50.2, 8.6), at(20, 50.3, 8.7, ['Büro'])]
    const framed = frameDay(analyzeDay(pts, MIN), { dayStartMs: DAY_START, dayEndMs: DAY_END, before: null, last: lastPointOf(pts) })
    const tail = framed.segments[framed.segments.length - 1] as Stay
    expect(tail).toMatchObject({ type: 'stay', end: DAY_END, lat: 50.3, name: 'Büro' })
    expect(framed.places).toBe(1)
  })
})

describe('transport estimate on a way', () => {
  /** Two stays 30 min each, with a way between them made of points every `step` minutes moving `dLat` degrees each. */
  function wayWith(step: number, dLat: number, count: number) {
    const pts: OwnTracksPoint[] = [at(0, 50.1, 8.5), at(30, 50.1, 8.5)]
    for (let i = 1; i <= count; i++) pts.push(at(30 + i * step, 50.1 + i * dLat, 8.5))
    const end = 30 + (count + 1) * step
    pts.push(at(end, 50.1 + (count + 1) * dLat, 8.5), at(end + 30, 50.1 + (count + 1) * dLat, 8.5))
    return analyzeDay(pts, MIN).segments.find((s) => s.type === 'leg')
  }

  it('says walking for about 5 km/h', () => {
    // 0.0007 deg ≈ 78 m per minute ≈ 4.7 km/h
    expect(wayWith(1, 0.0007, 12)).toMatchObject({ mode: 'walk' })
  })
  it('says bike for about 18 km/h', () => {
    // 0.0027 deg ≈ 300 m per minute = 18 km/h
    expect(wayWith(1, 0.0027, 12)).toMatchObject({ mode: 'bike' })
  })
  it('says car for about 60 km/h', () => {
    expect(wayWith(1, 0.009, 12)).toMatchObject({ mode: 'car' })
  })
  it('says train for a long, fast way', () => {
    expect(wayWith(5, 0.12, 6)).toMatchObject({ mode: 'train' })
  })
  it('says nothing for a very short way', () => {
    const leg = analyzeDay([at(0, 50.1, 8.5), at(30, 50.1, 8.5), at(31, 50.1012, 8.5), at(61, 50.1012, 8.5)], MIN)
      .segments.find((s) => s.type === 'leg')
    expect(leg).toBeDefined()
    expect(leg).not.toHaveProperty('mode')
  })
})
