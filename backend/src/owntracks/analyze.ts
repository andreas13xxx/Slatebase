/**
 * Turns the points of one day into stays and the ways between them — pure, no file access.
 *
 * A stay is a run of points that stays within {@link STAY_RADIUS_M} of its own running center and
 * lasts at least the minimum time. Everything between two stays is a way.
 */

import type { DaySegment, Leg, OwnTracksPoint, Stay } from './types.js'

/** Radius around the running center of a stay. */
export const STAY_RADIUS_M = 100
/** Faster than this between two points is a GPS jump, not travel. */
const MAX_SPEED_MS = 200 / 3.6

const EARTH_RADIUS_M = 6_371_000

/** Distance in meters between two WGS84 points. */
export function haversineM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180
  const dLat = (bLat - aLat) * rad
  const dLon = (bLon - aLon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

interface Cluster {
  points: OwnTracksPoint[]
  sumLat: number
  sumLon: number
}

function newCluster(point: OwnTracksPoint): Cluster {
  return { points: [point], sumLat: point.lat, sumLon: point.lon }
}

function centerOf(cluster: Cluster): { lat: number; lon: number } {
  return { lat: cluster.sumLat / cluster.points.length, lon: cluster.sumLon / cluster.points.length }
}

/** The region name most points of the cluster carry; the earliest wins a tie. */
function nameOf(points: OwnTracksPoint[]): string | undefined {
  const counts = new Map<string, number>()
  for (const point of points) for (const region of point.regions ?? []) counts.set(region, (counts.get(region) ?? 0) + 1)
  let best: string | undefined
  let bestCount = 0
  for (const [name, count] of counts) {
    if (count > bestCount) {
      best = name
      bestCount = count
    }
  }
  return best
}

/** Length of a path in meters; a jump faster than {@link MAX_SPEED_MS} counts for nothing. */
function pathLengthM(path: OwnTracksPoint[]): number {
  let total = 0
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    if (!a || !b) continue
    const meters = haversineM(a.lat, a.lon, b.lat, b.lon)
    const seconds = b.tst - a.tst
    if (seconds <= 0 ? meters > 500 : meters / seconds > MAX_SPEED_MS) continue
    total += meters
  }
  return total
}

export interface DayAnalysis {
  segments: DaySegment[]
  /** Kilometers: the sum of the legs' lengths, each rounded to a tenth as the table shows it. */
  km: number
  /** Number of stays. */
  places: number
}

/**
 * Analyzes the points of one day.
 *
 * @param points - Points of one day, any order, duplicates allowed.
 * @param minStayMs - Shortest stay that counts.
 */
export function analyzeDay(points: OwnTracksPoint[], minStayMs: number): DayAnalysis {
  const sorted = [...points].sort((a, b) => a.tst - b.tst)
  const unique: OwnTracksPoint[] = []
  for (const point of sorted) {
    const last = unique[unique.length - 1]
    if (last && last.tst === point.tst && last.device === point.device) continue
    unique.push(point)
  }

  // 1. Cut the day into runs of points that stay close together.
  const clusters: Cluster[] = []
  let current: Cluster | null = null
  for (const point of unique) {
    if (current === null) {
      current = newCluster(point)
      continue
    }
    const center = centerOf(current)
    if (haversineM(center.lat, center.lon, point.lat, point.lon) <= STAY_RADIUS_M) {
      current.points.push(point)
      current.sumLat += point.lat
      current.sumLon += point.lon
    } else {
      clusters.push(current)
      current = newCluster(point)
    }
  }
  if (current !== null) clusters.push(current)

  // 2. A run that lasted long enough is a stay; the points of the others are travel.
  type Item = { stay: Stay; points: OwnTracksPoint[] } | { travel: OwnTracksPoint[] }
  const items: Item[] = []
  for (const cluster of clusters) {
    const first = cluster.points[0]
    const last = cluster.points[cluster.points.length - 1]
    if (first && last && (last.tst - first.tst) * 1000 >= minStayMs) {
      const center = centerOf(cluster)
      items.push({
        stay: { type: 'stay', start: first.tst * 1000, end: last.tst * 1000, lat: center.lat, lon: center.lon, name: nameOf(cluster.points) },
        points: cluster.points,
      })
    } else {
      const tail = items[items.length - 1]
      if (tail && 'travel' in tail) tail.travel.push(...cluster.points)
      else items.push({ travel: [...cluster.points] })
    }
  }

  // 3. Put a leg between every two neighbors: the stays' edges plus the travel points in between.
  const segments: DaySegment[] = []
  let km = 0
  let places = 0
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    if (!item) continue
    if ('stay' in item) {
      segments.push(item.stay)
      places += 1
      const next = items[i + 1]
      // Two stays side by side: the way between them has no points of its own.
      if (next && 'stay' in next) {
        const from = item.points[item.points.length - 1]
        const to = next.points[0]
        if (from && to) {
          const leg = makeLeg(item.stay.end, next.stay.start, pathLengthM([from, to]))
          segments.push(leg)
          km += leg.distanceM / 1000
        }
      }
      continue
    }
    const before = items[i - 1]
    const after = items[i + 1]
    const path: OwnTracksPoint[] = []
    if (before && 'stay' in before) {
      const edge = before.points[before.points.length - 1]
      if (edge) path.push(edge)
    }
    path.push(...item.travel)
    if (after && 'stay' in after) {
      const edge = after.points[0]
      if (edge) path.push(edge)
    }
    const first = item.travel[0]
    const last = item.travel[item.travel.length - 1]
    if (!first || !last) continue
    const start = before && 'stay' in before ? before.stay.end : first.tst * 1000
    const end = after && 'stay' in after ? after.stay.start : last.tst * 1000
    const leg = makeLeg(start, end, pathLengthM(path))
    segments.push(leg)
    km += leg.distanceM / 1000
  }

  return { segments, km: roundTenth(km), places }
}

function makeLeg(start: number, end: number, meters: number): Leg {
  // Keep the length at the precision the table shows, so a re-read day adds up to the same total.
  return { type: 'leg', start, end, distanceM: Math.round(meters / 100) * 100 }
}

function roundTenth(km: number): number {
  return Math.round(km * 10) / 10
}
