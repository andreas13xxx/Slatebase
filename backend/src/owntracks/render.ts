/**
 * Markdown of the OwnTracks day file and the daily-note block — pure, no file access.
 *
 * Slatebase owns only the text between its markers. Whatever the user wrote before or after the markers
 * is carried over unchanged, so a hand-written remark in a day file survives every rewrite.
 */

import { cleanText } from './parse.js'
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

/** Length of a way, and where it began and ended when its track is known. */
function legDetails(leg: Leg): string {
  const km = `${(leg.distanceM / 1000).toFixed(1)} km`
  const from = leg.path?.[0]
  const to = leg.path?.[leg.path.length - 1]
  if (!from || !to || leg.path === undefined || leg.path.length < 2) return km
  return `${km} · [Start](${mapLink(from.lat, from.lon)}) → [Ziel](${mapLink(to.lat, to.lon)})`
}

function renderRows(segments: DaySegment[], zone: string): string[] {
  const rows: string[] = []
  for (const segment of segments) {
    const span = `${zoneParts(segment.start, zone).time}–${zoneParts(segment.end, zone).time}`
    const duration = formatDuration(segment.end - segment.start)
    if (segment.type === 'stay') {
      const label = segment.name === undefined || segment.name === '' ? 'Ort' : cleanText(segment.name)
      rows.push(`| ${span} | 📍 ${label} | ${duration} | ${coordinates(segment)} |`)
    } else {
      rows.push(`| ${span} | ➡️ Weg | ${duration} | ${legDetails(segment)} |`)
    }
  }
  return rows
}

/** Line colour of the ways on the map. */
const ROUTE_COLOR = '#3b82f6'

/** A GeoJSON FeatureCollection with one line per way that has at least two points. */
export interface RoutesGeoJson {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    properties: { label: string; km: number; stroke: string; time: string }
    geometry: { type: 'LineString'; coordinates: Array<[number, number]> }
  }>
}

/** The route file of a day, or `null` when no way has a line to draw. */
export function buildRoutes(segments: DaySegment[], zone: string): RoutesGeoJson | null {
  const features: RoutesGeoJson['features'] = []
  for (const segment of segments) {
    if (segment.type !== 'leg') continue
    const path = (segment as Leg).path
    if (!path || path.length < 2) continue
    features.push({
      type: 'Feature',
      properties: {
        label: 'Weg',
        km: Math.round(segment.distanceM / 100) / 10,
        stroke: ROUTE_COLOR,
        time: zoneParts(segment.start, zone).time,
      },
      geometry: { type: 'LineString', coordinates: path.map((p): [number, number] => [p.lon, p.lat]) },
    })
  }
  return features.length > 0 ? { type: 'FeatureCollection', features } : null
}

function renderMap(date: string, segments: DaySegment[], zone: string, geojsonPath?: string): string[] {
  const stays = segments.filter((s): s is Stay => s.type === 'stay').slice(0, MAX_MARKERS)
  const center = stays[0] ?? segments.find((x): x is Leg => x.type === 'leg' && (x.path?.length ?? 0) >= 2)?.path?.[0]
  if (!center) return []
  return [
    '',
    '```leaflet',
    `id: owntracks-${date}`,
    `lat: ${center.lat.toFixed(5)}`,
    `long: ${center.lon.toFixed(5)}`,
    'height: 350px',
    'defaultZoom: 12',
    ...stays.map((s) => `marker: default, ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}, , ${zoneParts(s.start, zone).time} ${(cleanText(s.name ?? '', 40) || 'Ort').replace(/,/g, ' ')}`),
    ...(geojsonPath !== undefined && buildRoutes(segments, zone) !== null ? [`geojson: [[${geojsonPath}]]`] : []),
    '```',
  ]
}

/**
 * The text Slatebase owns, markers included.
 *
 * @param geojsonPath - Vault path of the route file next to the day file; the map draws it when ways have a line.
 */
export function renderManagedDay(date: string, segments: DaySegment[], zone: string, geojsonPath?: string): string {
  const lines: string[] = [DAY_START]
  if (segments.length === 0) {
    lines.push('Keine Aufenthalte erkannt.')
  } else {
    lines.push('| Zeit | Was | Dauer | Details |', '|---|---|---:|---|', ...renderRows(segments, zone), ...renderMap(date, segments, zone, geojsonPath))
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
): RenderSuccess | RenderFailure {
  const block = renderManagedDay(date, segments, zone, geojsonPath)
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
