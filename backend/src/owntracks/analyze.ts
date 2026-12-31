/**
 * Turns the points of one day into stays and the ways between them — pure, no file access.
 *
 * A stay is a run of points that stays within {@link STAY_RADIUS_M} of its own running center and
 * lasts at least the minimum time. Everything between two stays is a way.
 */

import { estimateTransport } from './transport.js'
import { MAX_LEG_POINTS } from './types.js'
import type { DaySegment, Leg, OwnTracksPoint, Stay, TrackPoint } from './types.js'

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
  // A single hop (two stays side by side, no points in between) can be a train or a plane: take it as is.
  if (path.length === 2) {
    const [a, b] = path
    return a && b ? haversineM(a.lat, a.lon, b.lat, b.lon) : 0
  }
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
 * One track per day: with several devices the one with most points counts, so two phones at
 * different places do not interleave into a jagged line.
 */
function mainTrack(points: OwnTracksPoint[]): OwnTracksPoint[] {
  const perDevice = new Map<string, OwnTracksPoint[]>()
  for (const point of points) {
    const list = perDevice.get(point.device)
    if (list) list.push(point)
    else perDevice.set(point.device, [point])
  }
  let main: OwnTracksPoint[] = []
  for (const list of perDevice.values()) if (list.length > main.length) main = list
  return main
}

/** The latest point of the day's main track, or `null` for a day without points. */
export function lastPointOf(points: OwnTracksPoint[]): OwnTracksPoint | null {
  let last: OwnTracksPoint | null = null
  for (const point of mainTrack(points)) if (last === null || point.tst > last.tst) last = point
  return last
}

/**
 * Analyzes the points of one day.
 *
 * @param points - Points of one day, any order, duplicates allowed.
 * @param minStayMs - Shortest stay that counts.
 */
export function analyzeDay(points: OwnTracksPoint[], minStayMs: number): DayAnalysis {
  const main = mainTrack(points)

  const sorted = [...main].sort((a, b) => a.tst - b.tst)
  const deduped: OwnTracksPoint[] = []
  for (const point of sorted) {
    const last = deduped[deduped.length - 1]
    if (last && last.tst === point.tst) continue
    deduped.push(point)
  }
  // A single reading far from both neighbors, while those two are close together, is a GPS outlier.
  const unique = deduped.filter((point, i) => {
    const prev = deduped[i - 1]
    const next = deduped[i + 1]
    if (!prev || !next) return true
    return !(
      haversineM(prev.lat, prev.lon, next.lat, next.lon) <= STAY_RADIUS_M &&
      haversineM(prev.lat, prev.lon, point.lat, point.lon) > STAY_RADIUS_M &&
      haversineM(point.lat, point.lon, next.lat, next.lon) > STAY_RADIUS_M
    )
  })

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
          const leg = makeLeg(item.stay.end, next.stay.start, pathLengthM([from, to]), [from, to])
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
    const meters = pathLengthM(path)
    // A stray point between nothing and nothing is noise, not a way.
    if (!(before && 'stay' in before) && !(after && 'stay' in after) && meters < 100) continue
    const leg = makeLeg(start, end, meters, path)
    segments.push(leg)
    km += leg.distanceM / 1000
  }

  return { segments, km: roundTenth(km), places }
}

function makeLeg(start: number, end: number, meters: number, points: OwnTracksPoint[]): Leg {
  // Keep the length at the precision the table shows, so a re-read day adds up to the same total.
  const mode = estimateTransport(points, meters, end - start, (a, b) => haversineM(a.lat, a.lon, b.lat, b.lon))
  return {
    type: 'leg', start, end, distanceM: Math.round(meters / 100) * 100,
    ...(mode !== undefined ? { mode } : {}),
    path: thin(points),
  }
}

/** At most {@link MAX_LEG_POINTS} points, spread evenly; the first and the last always stay. */
function thin(points: OwnTracksPoint[]): Array<{ lat: number; lon: number }> {
  if (points.length <= MAX_LEG_POINTS) return points.map((p) => ({ lat: p.lat, lon: p.lon }))
  const out: Array<{ lat: number; lon: number }> = []
  const step = (points.length - 1) / (MAX_LEG_POINTS - 1)
  for (let i = 0; i < MAX_LEG_POINTS; i++) {
    const point = points[Math.round(i * step)]
    if (point) out.push({ lat: point.lat, lon: point.lon })
  }
  return out
}

/** Where a day is cut and what came before it. */
export interface DayFrame {
  /** Start of the day (epoch ms). */
  dayStartMs: number
  /** End of the day (epoch ms), or `null` for a day that is not over yet: its end is left as it is. */
  dayEndMs: number | null
  /** The last known position before this day, or `null` when nothing is known. */
  before: OwnTracksPoint | null
  /** The last position of this day. */
  last: OwnTracksPoint | null
}

function stayAt(point: TrackPoint & { regions?: string[] | undefined }, start: number, end: number): Stay {
  return { type: 'stay', start, end, lat: point.lat, lon: point.lon, name: point.regions?.[0] }
}

/**
 * Makes the day begin with a place at its first moment and (when the day is over) end with a place at
 * its last: the stay that was going on before midnight is carried in, and the last position goes on to
 * the end of the day. A day without any segment stays as it is.
 */
export function frameDay(analysis: DayAnalysis, frame: DayFrame): DayAnalysis {
  const first = analysis.segments[0]
  if (!first) return analysis
  const segments = [...analysis.segments]
  let places = analysis.places

  const { before, dayStartMs, dayEndMs, last } = frame
  if (before && first.start > dayStartMs) {
    if (first.type === 'stay') {
      if (haversineM(before.lat, before.lon, first.lat, first.lon) <= STAY_RADIUS_M) {
        segments[0] = { ...first, start: dayStartMs }
      } else {
        segments.unshift(stayAt(before, dayStartMs, first.start))
        places += 1
      }
    } else {
      segments[0] = { ...first, path: [{ lat: before.lat, lon: before.lon }, ...(first.path ?? [])] }
      segments.unshift(stayAt(before, dayStartMs, first.start))
      places += 1
    }
  }

  const tail = segments[segments.length - 1]
  if (dayEndMs !== null && tail && tail.end < dayEndMs) {
    if (tail.type === 'stay') {
      segments[segments.length - 1] = { ...tail, end: dayEndMs }
    } else if (last) {
      segments.push(stayAt(last, tail.end, dayEndMs))
      places += 1
    }
  }
  return { ...analysis, segments, places }
}

function roundTenth(km: number): number {
  return Math.round(km * 10) / 10
}
