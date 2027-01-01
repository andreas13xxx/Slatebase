/**
 * The markdown file of one day: reading, writing and merging. Pure (no file access).
 *
 * A row carries a hidden comment `<!--tl:KIND,START,END-->` (KIND `v` or `t`). It is how a row is
 * recognised again. The comma is a deliberate choice: a pipe inside the comment would split the
 * table cell. Rows read from a file keep their original text (`raw`) and are written back unchanged,
 * so nothing a person edited is lost. Only new rows are rendered from data.
 *
 * @module timeline/day-file
 */
import { MODE_ICON, MODE_LABEL, modeFromCell } from './modes.js'
import type { MergeResult, ParsedDay, TimelineEntry, TimelineEntryKind, TimelineMode, TimelinePoint } from './types.js'
import { isRealDate, localOf, toZoned } from './zone.js'
import { buildGeoJson } from './geojson.js'

/** Thrown when a day file has no table Slatebase can manage. The file is then left untouched. */
export class TimelineDayUnreadableError extends Error {
  readonly code = 'TIMELINE_DAY_UNREADABLE'

  constructor(reason: string) {
    super(reason)
    this.name = 'TimelineDayUnreadableError'
  }
}

const TABLE_HEADER = '| Zeit | Was | Dauer | Details |'
const TABLE_SEPARATOR = '|---|---|---:|---|'
const WEEKDAY = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']
const ROW_COMMENT = /<!--tl:([vt]),([^,>]+),([^,>]+?)-->/
const TOMBSTONE = /^<!--tl:deleted ([vt],[^>\s]+)-->\s*$/
/** The map block Slatebase writes (its id starts with `timeline-`). Other leaflet blocks are left alone. */
const LEAFLET_BLOCK = /```leaflet\n(?:[^`]*?\n)?id: timeline-[^`]*```[ \t]*\n?/
/** Limit of the name that lands in a table cell. */
export const MAX_NAME_LENGTH = 120

// ─── Small helpers ──────────────────────────────────────────────────────────

/** Key of an entry: kind and start to the minute. Stable across re-exports. */
export function entryKey(e: Pick<TimelineEntry, 'kind' | 'start'>): string {
  return `${e.kind === 'visit' ? 'v' : 't'},${e.start.slice(0, 16)}`
}

/** Cleans text from a foreign source so it is safe inside a table cell and a map block. */
export function sanitizeLabel(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/[`<>✎]/g, '')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
}

function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m} Min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} Std ${String(r).padStart(2, '0')} Min` : `${h} Std`
}

function formatKm(meters: number): string {
  return `${(meters / 1000).toFixed(1)} km`
}

function pointText(p: TimelinePoint): string {
  return `[${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}](https://www.google.com/maps?q=${p.lat.toFixed(6)},${p.lon.toFixed(6)})`
}

/** Label shown in the "Was" column of a visit, without the edit mark. */
export function visitLabel(e: Pick<TimelineEntry, 'semantic' | 'name'>): string {
  if (e.semantic === 'home') return '🏠 Zuhause'
  if (e.semantic === 'work') return '💼 Arbeit'
  return e.name ? `📍 ${e.name}` : '📍 Ort'
}

function formatTimeCell(e: TimelineEntry): string {
  const s = localOf(e.start, e.startMs)
  const en = localOf(e.end, e.endMs)
  if (en.date === s.date) return `${s.time}–${en.time}`
  return `${s.time}–${en.date.slice(8, 10)}.${en.date.slice(5, 7)}. ${en.time}`
}

// ─── Rows ───────────────────────────────────────────────────────────────────

/** Text of one table row. Entries read from a file are returned as they were. */
export function renderRow(e: TimelineEntry): string {
  if (e.raw !== undefined) return e.raw
  // Whole minutes between the printed times, so "18:35–18:55" reads as 20 Min.
  const minutes = Math.floor(e.endMs / 60000) - Math.floor(e.startMs / 60000)
  const mark = `<!--tl:${e.kind === 'visit' ? 'v' : 't'},${e.start},${e.end}-->`
  const edited = e.edited ? ' ✎' : ''
  if (e.kind === 'visit') {
    const details = e.point ? pointText(e.point) : ''
    return `| ${formatTimeCell(e)} | ${visitLabel(e)}${edited} | ${formatDuration(minutes)} | ${details} ${mark} |`
  }
  const mode = e.mode ?? 'other'
  const route = e.from && e.to ? ` · ${pointText(e.from)} → ${pointText(e.to)}` : ''
  return `| ${formatTimeCell(e)} | ${MODE_ICON[mode]} ${MODE_LABEL[mode]}${edited} | ${formatDuration(minutes)} | ${formatKm(e.distanceM ?? 0)}${route} ${mark} |`
}

/** A point link: the text has 4 decimals, the target keeps 6. The target wins so a re-read loses nothing. */
const POINT_LINK = /\[(-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\]\((?:https:\/\/www\.google\.com\/maps\?q=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?))?/g

function pointsIn(text: string): TimelinePoint[] {
  const out: TimelinePoint[] = []
  for (const m of text.matchAll(POINT_LINK)) {
    out.push({ lat: Number(m[3] ?? m[1]), lon: Number(m[4] ?? m[2]) })
  }
  return out
}

/**
 * Offset for a time typed on `date`: the one the day's own entries carry, else the fallback zone at noon.
 */
export function dayOffset(date: string, entries: readonly Pick<TimelineEntry, 'start'>[] = []): string {
  for (const e of entries) {
    const m = /[+-]\d{2}:\d{2}$/.exec(e.start)
    if (m) return m[0]
  }
  return toZoned(Date.parse(`${date}T12:00:00Z`)).iso.slice(-6)
}

/**
 * Reads one table row. Rows without a comment (typed by hand) become `edited` entries, placed on
 * `offset` (the day's own offset, see {@link dayOffset}).
 */
export function parseRow(line: string, date: string, offset?: string): TimelineEntry | null {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  const cells = inner.split('|').map((c) => c.trim())
  if (cells.length < 4) return null
  const [timeCell = '', whatCell = '', , detailsCell = ''] = cells
  const mark = ROW_COMMENT.exec(line)
  const edited = whatCell.includes('✎')
  const clean = whatCell.replace('✎', '').trim()
  const details = detailsCell.replace(ROW_COMMENT, '')
  const points = pointsIn(details)
  // Bounded digit runs: an unbounded `\d+` here is quadratic on a long run of digits (CodeQL js/polynomial-redos).
  const km = /(\d{1,9}(?:\.\d{1,9})?) km/.exec(details)
  const sortKey = /^\d\d:\d\d/.test(timeCell) ? timeCell.slice(0, 5) : '99:99'

  let kind: 'visit' | 'trip'
  let start: string
  let end: string
  if (mark) {
    kind = mark[1] === 'v' ? 'visit' : 'trip'
    start = mark[2] ?? ''
    end = mark[3] ?? ''
  } else {
    // Typed by hand: place it by the time cell, on the offset of that day.
    if (!isRealDate(date)) return null
    start = `${date}T${sortKey === '99:99' ? '23:59' : sortKey}:00${offset ?? dayOffset(date)}`
    end = start
    kind = km || points.length > 1 || modeFromCell(clean) ? 'trip' : 'visit'
  }
  const startMs = Date.parse(start)
  const endMs = Date.parse(end)
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null

  const entry: TimelineEntry = {
    kind, start, end, startMs, endMs, sortKey, edited: edited || !mark, raw: line.trim(),
  }
  if (kind === 'visit') {
    const p = points[0]
    if (p) entry.point = p
    entry.semantic = clean.includes('🏠') ? 'home' : clean.includes('💼') ? 'work' : 'other'
    const name = clean.replace(/^📍\s*/, '').trim()
    entry.name = entry.semantic !== 'other' || name === 'Ort' ? '' : name
  } else {
    entry.mode = modeFromCell(clean) ?? 'other'
    entry.distanceM = km ? Number(km[1]) * 1000 : 0
    if (points[0]) entry.from = points[0]
    if (points[1]) entry.to = points[1]
  }
  return entry
}

// ─── Reading a day file ─────────────────────────────────────────────────────

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/
const MANAGED_KEYS = new Set(['timeline', 'date', 'km', 'places'])

/**
 * Splits a day file into rows and untouched text.
 *
 * @throws TimelineDayUnreadableError when the file is not a timeline day or has no readable table.
 */
export function parseDay(markdown: string, fallbackDate?: string): ParsedDay {
  const text = markdown.replace(/\r\n/g, '\n')
  const fm = FRONTMATTER.exec(text)
  if (!fm) throw new TimelineDayUnreadableError('Es fehlt der Kopfbereich (Frontmatter) mit "timeline: true".')
  const fmLines = (fm[1] ?? '').split('\n')
  if (!fmLines.some((l) => /^timeline:\s*true\s*$/.test(l))) {
    throw new TimelineDayUnreadableError('Der Kopfbereich enthält nicht "timeline: true".')
  }
  const dateLine = fmLines.find((l) => /^date:\s*/.test(l))
  const date = dateLine?.replace(/^date:\s*/, '').trim().replace(/^["']|["']$/g, '') || fallbackDate || ''
  if (!isRealDate(date)) throw new TimelineDayUnreadableError('Das Datum im Kopfbereich fehlt oder ist ungültig.')
  const extraFrontmatter = fmLines.filter((l) => {
    const key = /^([A-Za-z0-9_-]+):/.exec(l)?.[1]
    return !(key && MANAGED_KEYS.has(key))
  })

  const body = text.slice(fm[0].length)
  const lines = body.split('\n')
  // The German header is what Slatebase writes; any four-column header over a `|---` line is accepted too,
  // so a later change of the header text never turns existing files unreadable.
  let headerAt = lines.findIndex((l) => l.trim() === TABLE_HEADER)
  if (headerAt < 0) {
    headerAt = lines.findIndex((l, i) =>
      /^\|(?:[^|]+\|){4}$/.test(l.trim()) && (lines[i + 1] ?? '').trim().startsWith('|---'))
  }
  if (headerAt < 0) throw new TimelineDayUnreadableError('Die Tabelle mit dem Kopf "Zeit | Was | Dauer | Details" fehlt.')
  let rowsFrom = headerAt + 1
  if (lines[rowsFrom]?.trim().startsWith('|---')) rowsFrom += 1
  let rowsTo = rowsFrom
  while (rowsTo < lines.length && (lines[rowsTo] ?? '').trim().startsWith('|')) rowsTo += 1

  // Rows typed by hand take the offset the generated rows of this day carry.
  let offset = dayOffset(date)
  for (let i = rowsFrom; i < rowsTo; i++) {
    const m = ROW_COMMENT.exec(lines[i] ?? '')
    if (m?.[2]) { offset = dayOffset(date, [{ start: m[2] }]); break }
  }
  const entries: TimelineEntry[] = []
  for (let i = rowsFrom; i < rowsTo; i++) {
    const entry = parseRow(lines[i] ?? '', date, offset)
    if (!entry) throw new TimelineDayUnreadableError(`Tabellenzeile ${i - rowsFrom + 1} ist nicht lesbar.`)
    entries.push(entry)
  }

  const tombstones: string[] = []
  const afterLines: string[] = []
  for (const l of lines.slice(rowsTo)) {
    const t = TOMBSTONE.exec(l)
    if (t?.[1]) tombstones.push(t[1])
    else afterLines.push(l)
  }
  const tail = afterLines.join('\n').replace(LEAFLET_BLOCK, '').replace(/^\n+/, '').replace(/\s+$/, '')
  const head = lines.slice(0, headerAt).join('\n')
  return { date, entries, tombstones, extraFrontmatter, head: head ? `${head}\n` : '', tail }
}

// ─── Writing a day file ─────────────────────────────────────────────────────

/** Totals shown in the frontmatter and the overview. */
export function dayTotals(entries: TimelineEntry[]): { km: number; places: number } {
  // Sum of the tenths of a kilometer that rows show, so a day read back from its file gets the same total.
  let tenths = 0
  let places = 0
  for (const e of entries) {
    if (e.kind === 'trip') tenths += Math.round((e.distanceM ?? 0) / 100)
    else places += 1
  }
  return { km: tenths / 10, places }
}

/** The map block for a day (empty string if there is nothing to draw). */
export function renderLeafletBlock(date: string, entries: TimelineEntry[], geojsonPath?: string): string {
  const visits = entries.filter((e) => e.kind === 'visit' && e.point)
  const center = visits[0]?.point ?? entries.find((e) => e.kind === 'trip' && e.from)?.from
  if (!center) return ''
  const lines = [
    '```leaflet',
    `id: timeline-${date}`,
    `lat: ${center.lat.toFixed(6)}`,
    `long: ${center.lon.toFixed(6)}`,
    'height: 350px',
    'defaultZoom: 12',
  ]
  for (const v of visits) {
    const p = v.point as TimelinePoint
    const label = sanitizeLabel(visitLabel(v).replace(/^[^\p{L}\p{N}]+/u, '')) || 'Ort'
    lines.push(`marker: default, ${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}, , ${localOf(v.start, v.startMs).time} ${label}`)
  }
  if (geojsonPath) lines.push(`geojson: [[${geojsonPath}]]`)
  lines.push('```')
  return `${lines.join('\n')}\n`
}

function sortEntries(entries: TimelineEntry[]): TimelineEntry[] {
  return entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.sortKey < b.e.sortKey ? -1 : a.e.sortKey > b.e.sortKey ? 1 : a.e.startMs - b.e.startMs || a.i - b.i))
    .map((x) => x.e)
}

/** Default heading of a new day. */
export function defaultHead(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const weekday = WEEKDAY[(new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay() + 6) % 7]
  return `\n# ${weekday}, ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}\n\n`
}

/** An empty day for a date. */
export function emptyDay(date: string): ParsedDay {
  return { date, entries: [], tombstones: [], extraFrontmatter: [], head: defaultHead(date), tail: '' }
}

/** Writes a day file. `geojsonPath` is the vault path of the route file next to it, if routes are on. */
export function renderDay(day: ParsedDay, geojsonPath?: string): string {
  const entries = sortEntries(day.entries)
  const { km, places } = dayTotals(entries)
  const fm = ['timeline: true', `date: ${day.date}`, `km: ${km}`, `places: ${places}`, ...day.extraFrontmatter]
  const table = [TABLE_HEADER, TABLE_SEPARATOR, ...entries.map(renderRow)].join('\n')
  // Link the route file only when the day has a route to draw; otherwise the link would point at nothing.
  const map = renderLeafletBlock(day.date, entries, geojsonPath !== undefined && buildGeoJson(entries) ? geojsonPath : undefined)
  let out = `---\n${fm.join('\n')}\n---\n${day.head}${table}\n`
  if (map) out += `\n${map}`
  if (day.tail) out += `\n${day.tail}\n`
  if (day.tombstones.length) out += `\n${day.tombstones.map((k) => `<!--tl:deleted ${k}-->`).join('\n')}\n`
  return out
}

// ─── Tombstones ─────────────────────────────────────────────────────────────

interface ParsedTombstone { startMs: number; endMs: number; place: string }

/**
 * Tombstone text of a deleted entry. A stay with a place gets the extended form
 * `v,START,STARTMS,ENDMS,LAT,LON`, so a re-export with shifted times is still recognised.
 * Everything else (and every tombstone written before) is just the key `KIND,START`.
 */
export function tombstoneFor(e: TimelineEntry): string {
  const key = entryKey(e)
  if (e.kind !== 'visit' || !e.point) return key
  return `${key},${e.startMs},${e.endMs},${placeKey(e.point)}`
}

/** The key (`KIND,START`) at the front of a tombstone of either form. */
export function tombstoneKey(t: string): string {
  return t.split(',').slice(0, 2).join(',')
}

/** Reads the extended form; undefined for the plain key or a damaged one. */
function parseTombstone(t: string): ParsedTombstone | undefined {
  const parts = t.split(',')
  if (parts.length !== 6 || parts[0] !== 'v') return undefined
  // `Number('')` is 0, so an empty field must be refused before the conversion.
  if (!parts.slice(2).every((x) => x.trim() !== '')) return undefined
  const startMs = Number(parts[2])
  const endMs = Number(parts[3])
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return undefined
  return { startMs, endMs, place: `${parts[4]},${parts[5]}` }
}

// ─── Merging ────────────────────────────────────────────────────────────────

/**
 * How much of the shorter of two entries the other covers (0 to 1). The shorter one decides, so a stay
 * that a later export has made longer (an ongoing visit) still counts as the one already there.
 * A zero-length entry counts as covered when it lies within a minute of the other.
 */
function overlapRatio(a: Pick<TimelineEntry, 'startMs' | 'endMs'>, b: Pick<TimelineEntry, 'startMs' | 'endMs'>): number {
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs)
  if (shorter <= 0) {
    const [point, other] = a.endMs - a.startMs <= 0 ? [a, b] : [b, a]
    return other.startMs - 60000 <= point.startMs && point.startMs <= other.endMs + 60000 ? 1 : 0
  }
  const overlap = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs)
  return overlap <= 0 ? 0 : overlap / shorter
}

/**
 * Adds entries that a day does not have yet.
 *
 * An incoming entry is skipped when its key has a tombstone, or when an existing entry of the
 * same kind covers at least half of the shorter of the two. Existing entries are never changed.
 */
export function mergeEntries(
  existing: TimelineEntry[],
  incoming: TimelineEntry[],
  tombstones: string[] = [],
): MergeResult {
  const dead = new Set(tombstones.map(tombstoneKey))
  const deadVisits = tombstones.map(parseTombstone).filter((t): t is ParsedTombstone => t !== undefined)
  const result = [...existing]
  let added = 0
  let skipped = 0
  for (const e of incoming) {
    const key = entryKey(e)
    // A deleted stay stays deleted when a later export shifts its times: same place, at least half overlap.
    const buried = dead.has(key) || (e.kind === 'visit' && e.point !== undefined &&
      deadVisits.some((t) => t.place === placeKey(e.point as TimelinePoint) && overlapRatio(t, e) >= 0.5))
    const present = buried || result.some((x) => x.kind === e.kind && overlapRatio(x, e) >= 0.5)
    if (present) {
      skipped += 1
      continue
    }
    result.push(e)
    added += 1
  }
  return { entries: sortEntries(result), added, skipped }
}

/** Groups entries by the day (local date) they start on. */
export function groupByDay(entries: TimelineEntry[]): Map<string, TimelineEntry[]> {
  const map = new Map<string, TimelineEntry[]>()
  for (const e of entries) {
    const date = e.start.slice(0, 10)
    const list = map.get(date)
    if (list) list.push(e)
    else map.set(date, [e])
  }
  return map
}

// ─── Changing a day ─────────────────────────────────────────────────────────

/** Rounds a point to about 11 m, the grain at which a place name is looked up and cached. */
export function placeKey(p: TimelinePoint): string {
  return `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`
}

/** True for a stay that still wants a name: another place than home or work, not named, not changed by hand. */
export function needsName(e: TimelineEntry): boolean {
  return e.kind === 'visit' && e.semantic === 'other' && !e.name && !e.edited && e.point !== undefined
}

/**
 * Gives unnamed stays the name `lookup` has for their place. Rows changed by hand, home and work
 * are left alone, and a naming does not count as a change by hand. Returns how many rows changed.
 */
export function applyNames(entries: TimelineEntry[], lookup: (key: string) => string | undefined): number {
  let changed = 0
  for (const e of entries) {
    if (!needsName(e) || !e.point) continue
    const name = lookup(placeKey(e.point))
    if (!name) continue
    const clean = sanitizeLabel(name)
    if (!clean) continue
    e.name = clean
    delete e.raw
    changed += 1
  }
  return changed
}

/** Edits a person can make to one entry. */
export interface EntryPatch {
  name?: string
  point?: TimelinePoint
  mode?: TimelineMode
}

/** Applies an edit. The row is written again from data and marked `✎`. Returns false if the patch does not fit the entry. */
export function patchEntry(entry: TimelineEntry, patch: EntryPatch): boolean {
  if (entry.kind === 'visit') {
    if (patch.mode !== undefined) return false
    // Home and work are shown by their fixed label, so a name would be dropped and the row only marked ✎.
    if (patch.name !== undefined && entry.semantic !== undefined && entry.semantic !== 'other') return false
    if (patch.name !== undefined) entry.name = sanitizeLabel(patch.name)
    if (patch.point !== undefined) entry.point = patch.point
  } else {
    if (patch.name !== undefined || patch.point !== undefined) return false
    if (patch.mode !== undefined) entry.mode = patch.mode
  }
  entry.edited = true
  delete entry.raw
  return true
}

/** Removes the entry with `key` and leaves a tombstone, so an import does not bring it back. Returns false if there is none. */
export function removeEntry(day: ParsedDay, key: string): boolean {
  const at = day.entries.findIndex((e) => entryKey(e) === key)
  if (at < 0) return false
  const [gone] = day.entries.splice(at, 1)
  if (gone && !day.tombstones.some((t) => tombstoneKey(t) === key)) day.tombstones.push(tombstoneFor(gone))
  return true
}

/** The data of a new entry a person adds by hand. */
export interface NewEntry {
  kind: TimelineEntryKind
  /** Local `HH:mm` of the start and of the end (the end may be on the next day with `endNextDay`). */
  startTime: string
  endTime: string
  endNextDay?: boolean
  name?: string
  point?: TimelinePoint
  mode?: TimelineMode
  from?: TimelinePoint
  to?: TimelinePoint
  distanceM?: number
}

function localToMs(date: string, time: string, offset: string): number {
  return Date.parse(`${date}T${time}:00${offset}`)
}

/**
 * Builds an entry for `date` from what a person typed. Returns a reason string if the data is not usable.
 * `offset` is the day's own offset (see {@link dayOffset}); the editor passes the one of the day's entries.
 */
export function buildEntry(date: string, data: NewEntry, dayOffsetText?: string): TimelineEntry | string {
  if (!isRealDate(date)) return 'Das Datum ist ungültig.'
  if (!/^\d{2}:\d{2}$/.test(data.startTime) || !/^\d{2}:\d{2}$/.test(data.endTime)) return 'Die Zeit muss die Form HH:mm haben.'
  const offset = dayOffsetText ?? dayOffset(date)
  const startMs = localToMs(date, data.startTime, offset)
  let endMs = localToMs(date, data.endTime, offset)
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return 'Die Zeit ist ungültig.'
  if (data.endNextDay) endMs += 86400000
  if (endMs < startMs) return 'Das Ende liegt vor dem Beginn.'
  const s = localOf(offset, startMs)
  const entry: TimelineEntry = {
    kind: data.kind, start: s.iso, end: localOf(offset, endMs).iso, startMs, endMs, sortKey: s.time, edited: true,
  }
  if (data.kind === 'visit') {
    if (!data.point) return 'Ein Aufenthalt braucht einen Ort auf der Karte.'
    entry.point = data.point
    entry.semantic = 'other'
    entry.name = sanitizeLabel(data.name ?? '')
  } else {
    if (!data.from || !data.to) return 'Eine Fahrt braucht Start und Ziel.'
    entry.from = data.from
    entry.to = data.to
    entry.mode = data.mode ?? 'other'
    entry.distanceM = data.distanceM !== undefined && data.distanceM >= 0 ? data.distanceM : 0
  }
  return entry
}
