/**
 * Week, month and year overviews built from the days — pure, no file access.
 *
 * Each overview is one markdown file with a table (a row per day, or per month for a year), the totals,
 * the places visited most and a `leaflet` map of them. Like a day file, only the text between the markers
 * is Slatebase's.
 */

import type { DayAnalysis } from './analyze.js'
import { pinType } from './marker-icons.js'
import { cleanText } from './parse.js'
import { DAY_END, DAY_START, MAP_LAYER_LINES, MAP_MAX_ZOOM, addDays, fitView, formatDuration, mapLink, markerLines, stayCell, stayMark, zoneParts } from './render.js'

/** Folder, inside the day-file folder, that holds the overviews. */
export const OVERVIEW_DIR = 'Übersicht'

/** Most places listed in the table of a period. */
const TOP_PLACES = 10
/** Most markers on the map of a period. */
const MAX_MARKERS = 50
/** Two stays this close (in degrees of the rounding grid, about 100 m) are the same place. */
const GRID_DIGITS = 3

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']

/** What one day adds to an overview. */
export interface DaySummary {
  date: string
  /** False for a day without any point. */
  hasData: boolean
  km: number
  places: number
  /** Time on the way, in ms. */
  awayMs: number
  stays: Array<{ lat: number; lon: number; name?: string | undefined; ms: number }>
  /** True when a way of the day has a line, so the day has a route file to draw. */
  hasRoute: boolean
}

/** The summary of a day without points. */
export function emptySummary(date: string): DaySummary {
  return { date, hasData: false, km: 0, places: 0, awayMs: 0, stays: [], hasRoute: false }
}

/** Boils the analysis of a day down to what the overviews need. */
export function summarizeDay(date: string, analysis: DayAnalysis): DaySummary {
  if (analysis.segments.length === 0) return emptySummary(date)
  let awayMs = 0
  let hasRoute = false
  const stays: DaySummary['stays'] = []
  for (const segment of analysis.segments) {
    if (segment.type === 'leg') {
      awayMs += segment.end - segment.start
      if ((segment.path?.length ?? 0) >= 2) hasRoute = true
    } else stays.push({ lat: segment.lat, lon: segment.lon, name: segment.name, ms: segment.end - segment.start })
  }
  return { date, hasData: true, km: analysis.km, places: analysis.places, awayMs, stays, hasRoute }
}

export type PeriodKind = 'week' | 'month' | 'year'

/** A week (Monday to Sunday, ISO numbering), a calendar month or a calendar year. */
export interface Period {
  kind: PeriodKind
  /** `2026-W52`, `2026-12` or `2026`; also the file name. */
  id: string
  /** First and last date, inclusive (`YYYY-MM-DD`). */
  from: string
  to: string
  title: string
}

function weekdayIndex(date: string): number {
  return (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7
}

function isoWeek(date: string): { year: number; week: number } {
  const thursday = new Date(`${addDays(date, 3 - weekdayIndex(date))}T00:00:00Z`)
  const year = thursday.getUTCFullYear()
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const firstThursday = Date.UTC(year, 0, 4 + 3 - ((jan4.getUTCDay() + 6) % 7))
  return { year, week: 1 + Math.round((thursday.getTime() - firstThursday) / (7 * 86_400_000)) }
}

const german = (date: string): string => `${date.slice(8, 10)}.${date.slice(5, 7)}.`

/** The week, the month and the year a date belongs to. */
export function periodsOf(date: string): Period[] {
  const { year, week } = isoWeek(date)
  const monday = addDays(date, -weekdayIndex(date))
  const month = date.slice(0, 7)
  const y = date.slice(0, 4)
  const monthNumber = Number(date.slice(5, 7))
  const nextMonth = monthNumber === 12 ? `${Number(y) + 1}-01-01` : `${y}-${String(monthNumber + 1).padStart(2, '0')}-01`
  return [
    {
      kind: 'week',
      id: `${year}-W${String(week).padStart(2, '0')}`,
      from: monday,
      to: addDays(monday, 6),
      title: `Woche ${week}, ${year} (${german(monday)}–${german(addDays(monday, 6))})`,
    },
    { kind: 'month', id: month, from: `${month}-01`, to: addDays(nextMonth, -1), title: `${MONTHS[monthNumber - 1] ?? month} ${y}` },
    { kind: 'year', id: y, from: `${y}-01-01`, to: `${y}-12-31`, title: y },
  ]
}

/** Every date of a period, in order. */
export function datesOf(period: Period): string[] {
  const dates: string[] = []
  for (let d = period.from; d <= period.to; d = addDays(d, 1)) dates.push(d)
  return dates
}

/** Vault path of the overview file of a period. */
export function overviewPath(folder: string, period: Period): string {
  return `${folder}/${OVERVIEW_DIR}/${period.id}.md`
}

interface Place {
  lat: number
  lon: number
  name: string | undefined
  ms: number
  days: Set<string>
}

/** The places of a period, most time first. A named place is one place however far its points spread. */
function topPlaces(summaries: DaySummary[]): Place[] {
  const places = new Map<string, Place>()
  for (const summary of summaries) {
    for (const stay of summary.stays) {
      const name = stay.name === undefined || stay.name === '' ? undefined : cleanText(stay.name)
      const key = name ?? `${stay.lat.toFixed(GRID_DIGITS)},${stay.lon.toFixed(GRID_DIGITS)}`
      const place = places.get(key) ?? { lat: stay.lat, lon: stay.lon, name, ms: 0, days: new Set<string>() }
      place.ms += stay.ms
      place.days.add(summary.date)
      places.set(key, place)
    }
  }
  return [...places.values()].sort((a, b) => b.ms - a.ms)
}

const placeLabel = (place: Place): string =>
  place.name ?? `[${place.lat.toFixed(4)}, ${place.lon.toFixed(4)}](${mapLink(place.lat, place.lon)})`

function dayLabel(date: string): string {
  const weekday = zoneParts(Date.parse(`${date}T12:00:00Z`), 'UTC').weekday
  return `${weekday} ${german(date)}`
}

/** The numbers of the totals line and the frontmatter. */
export interface OverviewTotals {
  km: number
  places: number
  days: number
}

function totalsOf(summaries: DaySummary[]): OverviewTotals {
  let km = 0
  let places = 0
  let days = 0
  for (const s of summaries) {
    if (!s.hasData) continue
    km += s.km
    places += s.places
    days += 1
  }
  return { km: Math.round(km * 10) / 10, places, days }
}

function dayRows(summaries: DaySummary[], folder: string): string[] {
  const rows = ['| Tag | km | Orte | Unterwegs |', '|---|---:|---:|---:|']
  for (const s of summaries) {
    if (!s.hasData) {
      rows.push(`| ${dayLabel(s.date)} | – | – | – |`)
      continue
    }
    const link = `[[${folder}/${s.date.slice(0, 4)}/${s.date.slice(5, 7)}/${s.date}\\|${dayLabel(s.date)}]]`
    rows.push(`| ${link} | ${s.km.toFixed(1)} | ${s.places} | ${formatDuration(s.awayMs)} |`)
  }
  return rows
}

function monthRows(summaries: DaySummary[], folder: string): string[] {
  const rows = ['| Monat | Tage | km | Orte |', '|---|---:|---:|---:|']
  for (let m = 1; m <= 12; m++) {
    const key = `${summaries[0]?.date.slice(0, 4) ?? ''}-${String(m).padStart(2, '0')}`
    const t = totalsOf(summaries.filter((s) => s.date.startsWith(key)))
    const name = MONTHS_SHORT[m - 1] ?? key
    rows.push(t.days === 0 ? `| ${name} | – | – | – |` : `| [[${folder}/${OVERVIEW_DIR}/${key}\\|${name}]] | ${t.days} | ${t.km.toFixed(1)} | ${t.places} |`)
  }
  return rows
}

/**
 * The route files the map of a week or month draws: one per day with a way line. A year would be up to
 * 365 files the plugin reads on every opening, so its map shows the places only.
 */
function routeFiles(period: Period, summaries: DaySummary[], folder: string): string[] {
  if (period.kind === 'year') return []
  return summaries
    .filter((s) => s.hasRoute)
    .map((s) => `${folder}/${s.date.slice(0, 4)}/${s.date.slice(5, 7)}/${s.date}.geojson`)
}

function mapBlock(period: Period, places: Place[], routes: string[]): string[] {
  const shown = places.slice(0, MAX_MARKERS)
  const view = fitView(shown)
  if (!view) return []
  return [
    '',
    '```leaflet',
    `id: owntracks-${period.id}`,
    `lat: ${view.lat.toFixed(5)}`,
    `long: ${view.lon.toFixed(5)}`,
    'height: 700px',
    `defaultZoom: ${view.zoom}`,
    `maxZoom: ${MAP_MAX_ZOOM}`,
    ...MAP_LAYER_LINES,
    ...markerLines(shown.map((p, i) => `${pinType(i + 1)}, ${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}, , ${stayMark(i + 1)} ${(p.name ?? `${p.lat.toFixed(3)} ${p.lon.toFixed(3)}`).replace(/,/g, ' ')} (${formatDuration(p.ms)})`)),
    // Several files go in a YAML list: a repeated `geojson:` key would make the plugin's YAML parse fail.
    ...(routes.length === 1 ? [`geojson: [[${routes[0]}]]`] : routes.length > 1 ? ['geojson:', ...routes.map((file) => `- [[${file}]]`)] : []),
    '```',
  ]
}

/**
 * The text Slatebase owns in an overview file, markers included, and the numbers for its frontmatter.
 *
 * @param summaries - One summary per date of the period, in order.
 * @param folder - The day-file folder, for the links.
 * @param routes - Draw the days' route files on the map (the "Wege in der Karte zeichnen" setting).
 */
export function renderOverviewBlock(
  period: Period,
  summaries: DaySummary[],
  folder: string,
  routes = false,
): { block: string; totals: OverviewTotals } {
  const totals = totalsOf(summaries)
  const lines: string[] = [DAY_START]
  if (totals.days === 0) {
    lines.push('Keine Aufenthalte erkannt.')
  } else {
    lines.push(...(period.kind === 'year' ? monthRows(summaries, folder) : dayRows(summaries, folder)))
    lines.push('', `**Summe:** ${totals.km.toFixed(1)} km an ${totals.days} Tagen`)
    const places = topPlaces(summaries)
    if (places.length > 0) {
      lines.push('', '| Ort | Tage | Zeit |', '|---|---:|---:|')
      for (const [i, place] of places.slice(0, TOP_PLACES).entries()) lines.push(`| ${stayCell(i + 1, folder)} ${placeLabel(place).replace(/[\\|]/g, '\\$&')} | ${place.days.size} | ${formatDuration(place.ms)} |`)
    }
    lines.push(...mapBlock(period, places, routes ? routeFiles(period, summaries, folder) : []))
  }
  lines.push(DAY_END)
  return { block: lines.join('\n'), totals }
}

/** The new overview file: frontmatter, heading and the managed block. */
export function newOverviewFile(period: Period, block: string, totals: OverviewTotals): string {
  return [
    '---',
    'owntracks: true',
    `overview: ${period.kind}`,
    `period: ${period.id}`,
    `places: ${totals.places}`,
    `km: ${totals.km}`,
    '---',
    '',
    `# ${period.title}`,
    '',
    block,
    '',
  ].join('\n')
}
