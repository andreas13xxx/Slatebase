import { describe, expect, it } from 'vitest'
import { analyzeDay, haversineM } from './analyze.js'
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
