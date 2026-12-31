/**
 * Estimates the means of transport of a way from its speed profile — pure, no file access.
 *
 * Only time and position are known, no map. So the guess is made from speeds alone: it tells walking,
 * cycling, driving, fast rail and flying apart fairly well, local transit only roughly (stop and go),
 * and it cannot see ships at all. Every result is an estimate and is shown as one.
 */

import type { OwnTracksPoint, TransportMode } from './types.js'

/** German label per mode. */
export const TRANSPORT_LABEL: Record<TransportMode, string> = {
  walk: 'Zu Fuß', bike: 'Fahrrad', car: 'Auto', transit: 'ÖPNV', train: 'Bahn', plane: 'Flugzeug',
}

/** Icon per mode. */
export const TRANSPORT_ICON: Record<TransportMode, string> = {
  walk: '🚶', bike: '🚲', car: '🚗', transit: '🚌', train: '🚆', plane: '✈️',
}

/** A way shorter than this is too short to tell. */
const MIN_DISTANCE_M = 150
/** Below this speed (km/h) between two points the device stood still (a stop, not movement). */
const STOP_KMH = 3
/** Jumps faster than this between two neighbors are GPS errors, except on a single hop. */
const JUMP_KMH = 1000

interface Hop {
  meters: number
  seconds: number
  kmh: number
}

function hopsOf(points: OwnTracksPoint[], distance: (a: OwnTracksPoint, b: OwnTracksPoint) => number): Hop[] {
  const hops: Hop[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (!a || !b) continue
    const seconds = b.tst - a.tst
    if (seconds <= 0) continue
    const meters = distance(a, b)
    hops.push({ meters, seconds, kmh: (meters / seconds) * 3.6 })
  }
  return hops
}

/** The value below which `share` of the total moved distance was covered, by speed. */
function distanceWeightedQuantile(hops: Hop[], share: number): number {
  const sorted = [...hops].sort((x, y) => x.kmh - y.kmh)
  const total = sorted.reduce((sum, h) => sum + h.meters, 0)
  if (total <= 0) return 0
  let seen = 0
  for (const hop of sorted) {
    seen += hop.meters
    if (seen >= total * share) return hop.kmh
  }
  return sorted[sorted.length - 1]?.kmh ?? 0
}

/**
 * Guesses the means of transport of one way.
 *
 * @param points - Every point of the way in order, with time (not the thinned track).
 * @param distanceM - The length of the way in meters.
 * @param durationMs - How long the way took, from leaving the stay to arriving at the next.
 * @param distance - Distance between two points in meters.
 * @returns The mode, or `undefined` when the way is too short or has no usable time.
 */
export function estimateTransport(
  points: OwnTracksPoint[],
  distanceM: number,
  durationMs: number,
  distance: (a: OwnTracksPoint, b: OwnTracksPoint) => number,
): TransportMode | undefined {
  if (distanceM < MIN_DISTANCE_M || durationMs <= 0) return undefined
  const avgKmh = (distanceM / (durationMs / 1000)) * 3.6

  // Two stays side by side: one hop, no profile. Only speed and distance can say anything.
  const hops = hopsOf(points, distance).filter((h) => h.kmh < JUMP_KMH)
  if (points.length <= 2 || hops.length === 0) {
    if (avgKmh >= 250 && distanceM >= 100_000) return 'plane'
    if (avgKmh >= 100) return 'train'
    if (avgKmh <= 7) return 'walk'
    if (avgKmh <= 25) return 'bike'
    return 'car'
  }

  const moving = hops.filter((h) => h.kmh >= STOP_KMH)
  const typical = distanceWeightedQuantile(moving.length > 0 ? moving : hops, 0.5)
  const fast = distanceWeightedQuantile(moving.length > 0 ? moving : hops, 0.9)
  const stopShare = hops.filter((h) => h.kmh < STOP_KMH).length / hops.length

  if (typical >= 250 && distanceM >= 50_000) return 'plane'
  // A car seldom keeps an average this high over a whole way; a fast train does.
  if (avgKmh >= 110 || (typical >= 120 && fast >= 150)) return 'train'
  if (typical <= 7 && fast <= 10) return 'walk'
  if (typical <= 25 && fast <= 35) {
    // Steady 10–25 km/h is a bike; the same speed with many stops is a bus or tram.
    return stopShare >= 0.25 && typical >= 15 ? 'transit' : 'bike'
  }
  // Stop and go at city speed: lines of local transport stop far more often than a car.
  if (avgKmh <= 45 && stopShare >= 0.3 && fast <= 70) return 'transit'
  return 'car'
}
