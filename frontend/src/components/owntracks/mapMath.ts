/**
 * Map maths of the places map: Web-Mercator projection and fitting a set of points into a box.
 *
 * @module components/owntracks/mapMath
 */

export const TILE = 256
export const MIN_ZOOM = 2
export const MAX_ZOOM = 19
export const MAX_LAT = 85.0511

/** A choice of base map: the tile address and the credit line that has to stay visible. */
export interface MapLayer {
  id: 'street' | 'satellite' | 'terrain'
  tileUrl: (zoom: number, x: number, y: number) => string
  credit: string
  creditUrl: string
}

/** The base maps of the places map; the first one is the opening choice. */
export const MAP_LAYERS: readonly MapLayer[] = [
  {
    id: 'street',
    tileUrl: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    credit: '© OpenStreetMap',
    creditUrl: 'https://www.openstreetmap.org/copyright',
  },
  {
    id: 'satellite',
    // Esri's tile order is zoom/row/column.
    tileUrl: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    credit: '© Esri, Maxar, Earthstar Geographics',
    creditUrl: 'https://www.esri.com/en-us/legal/terms/full-master-agreement',
  },
  {
    id: 'terrain',
    tileUrl: (z, x, y) => `https://tile.opentopomap.org/${z}/${x}/${y}.png`,
    credit: '© OpenTopoMap (CC-BY-SA), © OpenStreetMap',
    creditUrl: 'https://opentopomap.org/about',
  },
]

/** World pixel position of a coordinate at a zoom. */
export function project(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const size = TILE * 2 ** zoom
  const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))
  const sin = Math.sin((clamped * Math.PI) / 180)
  return { x: ((lon + 180) / 360) * size, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size }
}

/** Coordinate of a world pixel position at a zoom (inverse of {@link project}). */
export function unproject(x: number, y: number, zoom: number): { lat: number; lon: number } {
  const size = TILE * 2 ** zoom
  const n = Math.PI - (2 * Math.PI * y) / size
  return { lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lon: (x / size) * 360 - 180 }
}

/** Centre and the highest zoom at which all markers fit a box. */
export function fitMarkers(markers: ReadonlyArray<{ lat: number; lon: number }>, width: number, height: number): { lat: number; lon: number; zoom: number } {
  const first = markers[0]
  if (!first) return { lat: 51, lon: 10, zoom: 5 }
  let [minLat, maxLat, minLon, maxLon] = [first.lat, first.lat, first.lon, first.lon]
  for (const m of markers) {
    minLat = Math.min(minLat, m.lat)
    maxLat = Math.max(maxLat, m.lat)
    minLon = Math.min(minLon, m.lon)
    maxLon = Math.max(maxLon, m.lon)
  }
  const pad = 48
  for (let zoom = MAX_ZOOM; zoom >= MIN_ZOOM; zoom--) {
    const a = project(maxLat, minLon, zoom)
    const b = project(minLat, maxLon, zoom)
    if (Math.abs(b.x - a.x) <= width - pad * 2 && Math.abs(b.y - a.y) <= height - pad * 2) {
      return { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2, zoom: Math.min(zoom, 16) }
    }
  }
  return { lat: (minLat + maxLat) / 2, lon: (minLon + maxLon) / 2, zoom: MIN_ZOOM }
}
