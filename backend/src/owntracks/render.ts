/**
 * Markdown of the OwnTracks day file and the daily-note block — pure, no file access.
 *
 * Slatebase owns only the text between its markers. Whatever the user wrote before or after the markers
 * is carried over unchanged, so a hand-written remark in a day file survives every rewrite.
 */

import { cleanText } from './parse.js'
import { pinFilePath, pinType } from './marker-icons.js'
import { TRANSPORT_ICON, TRANSPORT_LABEL } from './transport.js'
import type { DaySegment, Leg, Stay } from './types.js'

export const DAY_START = '<!--ot:start-->'
export const DAY_END = '<!--ot:end-->'
export const DAILY_START = '<!--owntracks:start-->'
export const DAILY_END = '<!--owntracks:end-->'

/** Most map markers in one day file; a day with more stays still lists every row in the table. */
const MAX_MARKERS = 50

// ─── Time ────────────────────────────────────────────────────────────────────

interface ZoneParts {
  date: string
  time: string
  weekday: string
}

const formatters = new Map<string, { parts: Intl.DateTimeFormat; weekday: Intl.DateTimeFormat }>()

function formattersFor(zone: string): { parts: Intl.DateTimeFormat; weekday: Intl.DateTimeFormat } {
  let found = formatters.get(zone)
  if (!found) {
    found = {
      parts: new Intl.DateTimeFormat('en-CA', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      }),
      weekday: new Intl.DateTimeFormat('de-DE', { timeZone: zone, weekday: 'short' }),
    }
    formatters.set(zone, found)
  }
  return found
}

/** True when the string names a zone the runtime knows. */
export function isKnownZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** Local date (`YYYY-MM-DD`), time (`HH:mm`) and short German weekday of a moment in a zone. */
export function zoneParts(ms: number, zone: string): ZoneParts {
  const { parts, weekday } = formattersFor(zone)
  const get = (type: string): string => parts.formatToParts(ms).find((p) => p.type === type)?.value ?? '00'
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
    weekday: weekday.format(ms).replace('.', ''),
  }
}

/** The date `days` after (or before, when negative) a `YYYY-MM-DD` date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** Epoch ms of the first minute (`00:00`) of a local date in a zone. */
function zoneDayStart(date: string, zone: string): number {
  let guess = Date.parse(`${date}T00:00:00Z`)
  // The offset can change within the day (DST): two rounds settle it.
  for (let i = 0; i < 2; i++) {
    const { date: d, time } = zoneParts(guess, zone)
    const shown = Date.parse(`${d}T${time}:00Z`)
    guess -= shown - Date.parse(`${date}T00:00:00Z`)
  }
  return guess
}

/** First moment (`00:00`) and last minute (`23:59`) of a local date in a zone, in epoch ms. */
export function zoneDayBounds(date: string, zone: string): { startMs: number; endMs: number } {
  return { startMs: zoneDayStart(date, zone), endMs: zoneDayStart(addDays(date, 1), zone) - 60_000 }
}

/** `9 Std 20 Min`, `20 Min`, `< 1 Min`. */
export function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return '< 1 Min'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} Min`
  return rest === 0 ? `${hours} Std` : `${hours} Std ${rest} Min`
}

export function mapLink(lat: number, lon: number): string {
  const a = lat.toFixed(5)
  const o = lon.toFixed(5)
  return `https://www.openstreetmap.org/?mlat=${a}&mlon=${o}#map=16/${a}/${o}`
}

function coordinates(stay: Stay): string {
  return `[${stay.lat.toFixed(4)}, ${stay.lon.toFixed(4)}](${mapLink(stay.lat, stay.lon)})`
}

function germanDate(date: string): string {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`
}

// ─── Day file ────────────────────────────────────────────────────────────────

/** Most intermediate points listed in the details of one way. */
const MAX_VIA_LINKS = 8

/** Length of a way, and where it began, passed and ended when its track is known. */
function legDetails(leg: Leg): string {
  const km = `${(leg.distanceM / 1000).toFixed(1)} km`
  const path = leg.path
  const from = path?.[0]
  const to = path?.[path.length - 1]
  if (!path || !from || !to || path.length < 2) return km
  const inner = path.slice(1, -1)
  const step = Math.max(1, Math.ceil(inner.length / MAX_VIA_LINKS))
  const via = inner
    .filter((_, i) => i % step === 0)
    .map((p, i) => `[${i + 1}](${mapLink(p.lat, p.lon)})`)
  const parts = [`[Start](${mapLink(from.lat, from.lon)})`, ...(via.length > 0 ? [`Via ${via.join(' ')}`] : []), `[Ziel](${mapLink(to.lat, to.lon)})`]
  return `${km} · ${parts.join(' → ')}`
}

/** "Weg", with the estimated means of transport when there is one ("Weg · 🚶 Zu Fuß (geschätzt)"). */
function legLabel(leg: Leg): string {
  return leg.mode === undefined ? 'Weg' : `Weg · ${TRANSPORT_ICON[leg.mode]} ${TRANSPORT_LABEL[leg.mode]} (geschätzt)`
}

/** The number a stay carries in the table and on its map marker, so a row and a marker are matched by eye. */
export function stayMark(number: number): string {
  return `#${number}`
}

/**
 * The marker of a stay in a table: the pin image the map shows (embedded from the module's pin folder),
 * or `📍 #n` when no pin folder is given or the number has no image.
 *
 * @param folder - The module's folder in the vault, where `pins/pin-<n>.svg` lives.
 */
export function stayCell(number: number, folder?: string): string {
  const file = folder === undefined ? null : pinFilePath(folder, number)
  return file === null ? `📍 ${stayMark(number)}` : `![[${file}]]`
}

/**
 * The number of every stay of a day: the same place gets the same number however often the day returns
 * to it ("Zuhause" in the morning and in the evening is #1 both times). A place is its name, or its rounded
 * coordinates when it has none. Numbers run in the order the places first appear.
 */
export function placeNumbers(stays: Stay[]): number[] {
  const seen = new Map<string, number>()
  return stays.map((stay) => {
    const name = cleanText(stay.name ?? '')
    const key = name !== '' ? name : `${stay.lat.toFixed(3)},${stay.lon.toFixed(3)}`
    const known = seen.get(key)
    if (known !== undefined) return known
    seen.set(key, seen.size + 1)
    return seen.size
  })
}

/**
 * @param colored - The map draws the ways: each way with a line gets the emoji of its line colour.
 */
function renderRows(segments: DaySegment[], zone: string, colored: boolean, pinRoot?: string): string[] {
  const rows: string[] = []
  let track = 0
  let stayIndex = 0
  const numbers = placeNumbers(segments.filter((s): s is Stay => s.type === 'stay'))
  for (const segment of segments) {
    const span = `${zoneParts(segment.start, zone).time}–${zoneParts(segment.end, zone).time}`
    const duration = formatDuration(segment.end - segment.start)
    if (segment.type === 'stay') {
      const label = segment.name === undefined || segment.name === '' ? 'Ort' : cleanText(segment.name)
      const stayNo = numbers[stayIndex++] ?? 0
      rows.push(`| ${span} | ${stayCell(stayNo, pinRoot)} ${label} | ${duration} | ${coordinates(segment)} |`)
    } else {
      const dot = colored && hasTrack(segment) ? `${routeColor(track++).emoji} ` : ''
      rows.push(`| ${span} | ${dot}${legLabel(segment)} | ${duration} | ${legDetails(segment)} |`)
    }
  }
  return rows
}

/**
 * Colours of the ways on the map, one per way in turn, each with the round emoji the table shows next to
 * the way. The hues are picked to look like the emoji, so a reader matches row and line by eye.
 */
const ROUTE_COLORS: ReadonlyArray<{ stroke: string; emoji: string }> = [
  { stroke: '#2563eb', emoji: '🔵' },
  { stroke: '#dc2626', emoji: '🔴' },
  { stroke: '#16a34a', emoji: '🟢' },
  { stroke: '#ea580c', emoji: '🟠' },
  { stroke: '#9333ea', emoji: '🟣' },
  { stroke: '#ca8a04', emoji: '🟡' },
  { stroke: '#92400e', emoji: '🟤' },
  { stroke: '#111827', emoji: '⚫' },
]

/** True when a way has a line on the map. */
function hasTrack(leg: Leg): boolean {
  return (leg.path?.length ?? 0) >= 2
}

/** The colour of the n-th way with a line; after the last one the list starts again. */
function routeColor(n: number): { stroke: string; emoji: string } {
  return ROUTE_COLORS[n % ROUTE_COLORS.length] as { stroke: string; emoji: string }
}

/** Line width in pixels; Leaflet's default of 2 at 60 % opacity is hard to see under the markers. */
const ROUTE_WIDTH = 4
const ROUTE_OPACITY = 0.9

/**
 * Highest zoom of the maps. The Leaflet plugin stops at 10 without it, about a town; its default tiles
 * (OpenTopoMap) go to 17.
 */
export const MAP_MAX_ZOOM = 17

/**
 * The base layers of every map, switched in the plugin's layer control: the plain street map, aerial
 * photos and terrain (OpenTopoMap). The place names of the aerial view are an overlay that is off by default.
 */
export const MAP_LAYER_LINES: readonly string[] = [
  // The plugin's own default tiles are off: they depend on a setting of the vault and, in some versions,
  // on an API key. The first tile server is what the map opens with.
  'osmLayer: false',
  'tileServer:',
  '- https://tile.openstreetmap.org/{z}/{x}/{y}.png|Straßenkarte',
  '- https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}|Satellit',
  '- https://tile.opentopomap.org/{z}/{x}/{y}.png|Gelände',
  'tileOverlay:',
  '- https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}|Ortsnamen',
]

/**
 * The `marker` entries of a map as one YAML list. Repeated `marker:` lines are the plugin's own syntax,
 * but they are a duplicate key for a YAML parser: the plugin then falls back to splitting lines at every
 * colon, which loses the tile servers (no layer control) and cuts every URL. A list is valid YAML and the
 * plugin reads it the same way. Each entry is quoted, because a ` #` inside it would start a YAML comment
 * and drop the rest of the description.
 */
export function markerLines(entries: readonly string[]): string[] {
  return entries.length === 0 ? [] : ['marker:', ...entries.map((e) => `- ${JSON.stringify(e)}`)]
}

/** The opening view of a map: its centre and the zoom that shows all points. */
export interface MapView {
  lat: number
  lon: number
  zoom: number
}

/** Room for the points inside the 350 px high map, minus a margin for the markers and the controls. */
const VIEW_WIDTH_PX = 640
const VIEW_HEIGHT_PX = 290
/** One point alone opens at street level, not at the deepest zoom. */
const VIEW_MAX_ZOOM = 15
const VIEW_MIN_ZOOM = 3

/**
 * The view that shows every point. Computed here instead of the plugin's `zoomFeatures`, which fits the
 * bounds before the map has its size in Slatebase and then opens on the whole world.
 */
export function fitView(points: Array<{ lat: number; lon: number }>): MapView | null {
  const first = points[0]
  if (!first) return null
  let south = first.lat, north = first.lat, west = first.lon, east = first.lon
  for (const p of points) {
    south = Math.min(south, p.lat); north = Math.max(north, p.lat)
    west = Math.min(west, p.lon); east = Math.max(east, p.lon)
  }
  // Web Mercator: x grows with the longitude, y with ln(tan(pi/4 + lat/2)); a zoom step doubles both.
  const mercY = (lat: number): number => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
  const spanX = (east - west) / 360
  const spanY = (mercY(north) - mercY(south)) / (2 * Math.PI)
  let zoom = VIEW_MAX_ZOOM
  while (zoom > VIEW_MIN_ZOOM && (spanX * 256 * 2 ** zoom > VIEW_WIDTH_PX || spanY * 256 * 2 ** zoom > VIEW_HEIGHT_PX)) zoom--
  return { lat: (south + north) / 2, lon: (west + east) / 2, zoom }
}

/** A GeoJSON FeatureCollection with one line per way that has at least two points. */
export interface RoutesGeoJson {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: { label: string; km: number; stroke: string; 'stroke-width': number; 'stroke-opacity': number; time: string }
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> }
  }>
}

/** The route file of a day, or `null` when no way has a line to draw. */
export function buildRoutes(segments: DaySegment[], zone: string): RoutesGeoJson | null {
  const features: RoutesGeoJson['features'] = []
  for (const segment of segments) {
    if (segment.type !== 'leg') continue
    const path = (segment as Leg).path
    if (!path || !hasTrack(segment as Leg)) continue
    const color = routeColor(features.length)
    features.push({
      type: 'Feature',
      properties: {
        label: legLabel(segment),
        km: Math.round(segment.distanceM / 100) / 10,
        stroke: color.stroke,
        'stroke-width': ROUTE_WIDTH,
        'stroke-opacity': ROUTE_OPACITY,
        time: zoneParts(segment.start, zone).time,
      },
      geometry: { type: 'LineString', coordinates: path.map((p): [number, number] => [p.lon, p.lat]) },
    })
  }
  return features.length > 0 ? { type: 'FeatureCollection', features } : null
}

/** True when the day's map draws the ways: there is a route file and a way with a line. */
function drawsRoutes(segments: DaySegment[], zone: string, geojsonPath?: string): boolean {
  return geojsonPath !== undefined && buildRoutes(segments, zone) !== null
}

function renderMap(date: string, segments: DaySegment[], zone: string, geojsonPath?: string): string[] {
  const allStays = segments.filter((s): s is Stay => s.type === 'stay')
  const numbers = placeNumbers(allStays)
  const stays = allStays.slice(0, MAX_MARKERS)
  const routes = drawsRoutes(segments, zone, geojsonPath)
  const tracks = routes ? segments.flatMap((s) => (s.type === 'leg' ? (s.path ?? []) : [])) : []
  const view = fitView([...stays, ...tracks])
  if (!view) return []
  return [
    '',
    '```leaflet',
    `id: owntracks-${date}`,
    `lat: ${view.lat.toFixed(5)}`,
    `long: ${view.lon.toFixed(5)}`,
    'height: 700px',
    `defaultZoom: ${view.zoom}`,
    `maxZoom: ${MAP_MAX_ZOOM}`,
    ...MAP_LAYER_LINES,
    ...markerLines(stays.map((s, i) => `${pinType(numbers[i] ?? 0)}, ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}, , ${stayMark(numbers[i] ?? 0)} ${zoneParts(s.start, zone).time} ${(cleanText(s.name ?? '') || 'Ort').replace(/,/g, ' ')}`)),
    ...(routes ? [`geojson: [[${geojsonPath}]]`] : []),
    '```',
  ]
}

/**
 * The text Slatebase owns, markers included.
 *
 * @param geojsonPath - Vault path of the route file next to the day file; the map draws it when ways have a line.
 * @param pinRoot - The module's folder; the table embeds the pin images from its `pins/` folder.
 */
export function renderManagedDay(date: string, segments: DaySegment[], zone: string, geojsonPath?: string, pinRoot?: string): string {
  const lines: string[] = [DAY_START]
  if (segments.length === 0) {
    lines.push('Keine Aufenthalte erkannt.')
  } else {
    lines.push('| Zeit | Was | Dauer | Details |', '|---|---|---:|---|', ...renderRows(segments, zone, drawsRoutes(segments, zone, geojsonPath), pinRoot), ...renderMap(date, segments, zone, geojsonPath))
  }
  lines.push(DAY_END)
  return lines.join('\n')
}

/** Why a file could not be built from what is there. */
export interface RenderFailure {
  ok: false
  reason: string
}

export interface RenderSuccess {
  ok: true
  text: string
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

/** True when the text's frontmatter says Slatebase's OwnTracks module wrote the file. */
export function isOwnTracksDayFile(text: string): boolean {
  const fm = FRONTMATTER.exec(text)
  return fm !== null && /^owntracks:\s*true\s*$/m.test(fm[1] ?? '')
}

/** Replaces the part between two markers, or appends the block when there are none. */
export function replaceBetween(text: string, start: string, end: string, block: string): RenderSuccess | RenderFailure {
  const from = text.indexOf(start)
  const to = from === -1 ? text.indexOf(end) : text.indexOf(end, from + start.length)
  if (from === -1 && to === -1) {
    return { ok: true, text: `${text.replace(/\s+$/, '')}\n\n${block}\n` }
  }
  if (from === -1 || to === -1 || to < from) {
    return { ok: false, reason: `Die Markierungen ${start} und ${end} sind unvollständig oder vertauscht. Die Datei bleibt unverändert.` }
  }
  return { ok: true, text: text.slice(0, from) + block + text.slice(to + end.length) }
}

/**
 * The day file for a date.
 *
 * @param existing - Current text of the file, or `null` when there is none.
 * @returns The new text, or why the file must be left alone (somebody else's note, broken markers).
 */
export function renderDayFile(
  date: string,
  segments: DaySegment[],
  stats: { km: number; places: number },
  zone: string,
  existing: string | null,
  geojsonPath?: string,
  pinRoot?: string,
): RenderSuccess | RenderFailure {
  const block = renderManagedDay(date, segments, zone, geojsonPath, pinRoot)
  if (existing === null) {
    const weekday = zoneParts(Date.parse(`${date}T12:00:00Z`), 'UTC').weekday
    const text = [
      '---',
      'owntracks: true',
      `date: ${date}`,
      `places: ${stats.places}`,
      `km: ${stats.km}`,
      '---',
      '',
      `# ${weekday}, ${germanDate(date)}`,
      '',
      block,
      '',
    ].join('\n')
    return { ok: true, text }
  }
  if (!isOwnTracksDayFile(existing)) {
    return { ok: false, reason: 'An dieser Stelle liegt eine eigene Notiz (ohne "owntracks: true" im Kopf). Sie bleibt unverändert.' }
  }
  const replaced = replaceBetween(existing, DAY_START, DAY_END, block)
  if (!replaced.ok) return replaced
  return { ok: true, text: updateHeader(replaced.text, stats) }
}

/** Updates the numbers in the frontmatter, only where the lines exist. */
export function updateHeader(text: string, stats: { km: number; places: number }): string {
  const fm = FRONTMATTER.exec(text)
  if (!fm) return text
  const updated = (fm[1] ?? '')
    .replace(/^places:.*$/m, `places: ${stats.places}`)
    .replace(/^km:.*$/m, `km: ${stats.km}`)
  // Function replacers: a `$` in the user's own frontmatter lines must not act as a replacement pattern.
  return text.replace(fm[0], () => fm[0].replace(fm[1] ?? '', () => updated))
}

// ─── Daily note ──────────────────────────────────────────────────────────────

/**
 * The block for the daily note.
 *
 * @param dayFileLink - Vault path of the day file without `.md`.
 */
export function renderDailyBlock(segments: DaySegment[], zone: string, dayFileLink: string): string {
  const lines: string[] = [DAILY_START, '## Orte']
  const stays = segments.filter((s): s is Stay => s.type === 'stay')
  if (stays.length === 0) {
    lines.push('- Keine Aufenthalte erkannt')
  } else {
    for (const stay of stays) {
      const span = `${zoneParts(stay.start, zone).time}–${zoneParts(stay.end, zone).time}`
      const where = stay.name === undefined || stay.name === '' ? coordinates(stay) : cleanText(stay.name)
      lines.push(`- ${span} ${where} (${formatDuration(stay.end - stay.start)})`)
    }
  }
  lines.push(`→ [[${dayFileLink}|Tagesdatei]]`, DAILY_END)
  return lines.join('\n')
}

/** Puts the block into the daily note, replacing the earlier one or appending at the end. */
export function applyDailyBlock(existing: string, block: string): RenderSuccess | RenderFailure {
  return replaceBetween(existing, DAILY_START, DAILY_END, block)
}
