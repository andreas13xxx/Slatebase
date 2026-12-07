/**
 * Routes of a day as GeoJSON, for the `geojson:` key of the Leaflet block.
 *
 * @module timeline/geojson
 */
import { MODE_COLOR, MODE_LABEL } from './modes.js'
import type { TimelineEntry } from './types.js'

/** A GeoJSON FeatureCollection with one line per trip that has a start and an end. */
export interface TimelineGeoJson {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: { mode: string; label: string; km: number; stroke: string; time: string }
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> }
  }>
}

/** Builds the route file of a day. Returns null when no trip has both ends. */
export function buildGeoJson(entries: TimelineEntry[]): TimelineGeoJson | null {
  const features: TimelineGeoJson['features'] = []
  for (const e of entries) {
    if (e.kind !== 'trip' || !e.from || !e.to) continue
    const mode = e.mode ?? 'other'
    features.push({
      type: 'Feature',
      properties: {
        mode,
        label: MODE_LABEL[mode],
        km: Math.round((e.distanceM ?? 0) / 100) / 10,
        stroke: MODE_COLOR[mode],
        time: e.sortKey,
      },
      geometry: { type: 'LineString', coordinates: [[e.from.lon, e.from.lat], [e.to.lon, e.to.lat]] },
    })
  }
  return features.length ? { type: 'FeatureCollection', features } : null
}
