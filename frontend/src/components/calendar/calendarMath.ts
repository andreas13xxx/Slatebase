/**
 * Pure date and layout helpers of the calendar view. No DOM, no React, no timers: everything
 * works in the browser's local time zone, weeks start on Monday (ISO).
 *
 * @module components/calendar/calendarMath
 */

import type { CalendarEventInfo } from '../../api'

export type CalendarViewKind = 'day' | 'week' | 'month' | 'year'

export const MINUTES_PER_DAY = 24 * 60
/** Rows of the month grid: fixed, so the view keeps its height from month to month. */
export const MONTH_GRID_WEEKS = 6
/** Zero-length timed events are drawn this long. */
export const MIN_EVENT_MINUTES = 20

// --- Dates ---------------------------------------------------------------------------------

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** Calendar-day arithmetic (DST-safe: works on the date fields, not on milliseconds). */
export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds())
}

/** Moves by whole months and clamps the day (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date: Date, months: number): Date {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1, date.getHours(), date.getMinutes())
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(date.getDate(), lastDay))
  return target
}

export function startOfWeek(date: Date): Date {
  const day = startOfDay(date)
  return addDays(day, -((day.getDay() + 6) % 7))
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** `YYYY-MM-DD` in local time. */
export function toDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${String(date.getFullYear()).padStart(4, '0')}-${month}-${day}`
}

/** Local midnight of a `YYYY-MM-DD` key, or null for anything that is not a real date. */
export function parseDayKey(key: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!match) return null
  return realDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

function realDate(year: number, month: number, day: number): Date | null {
  const date = new Date(year, month - 1, day)
  // `new Date(2026, 1, 31)` rolls over to March; a date that changed is not a date.
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null
}

/** ISO 8601 week number (1-53). */
export function isoWeekNumber(date: Date): number {
  const day = startOfDay(date)
  // The Thursday of this week decides which year the week belongs to.
  const thursday = addDays(day, 3 - ((day.getDay() + 6) % 7))
  const firstThursday = new Date(thursday.getFullYear(), 0, 4)
  const firstWeekThursday = addDays(firstThursday, 3 - ((firstThursday.getDay() + 6) % 7))
  return 1 + Math.round((thursday.getTime() - firstWeekThursday.getTime()) / (7 * 86_400_000))
}

export function weekDays(date: Date): Date[] {
  const first = startOfWeek(date)
  return Array.from({ length: 7 }, (_, i) => addDays(first, i))
}

/** Six weeks starting on the Monday on or before the first of the month. */
export function monthGrid(date: Date): Date[][] {
  const first = startOfWeek(startOfMonth(date))
  return Array.from({ length: MONTH_GRID_WEEKS }, (_, week) => Array.from({ length: 7 }, (_, day) => addDays(first, week * 7 + day)))
}

// --- Views ---------------------------------------------------------------------------------

/** The `[from, to)` window a view needs from the server. */
export function viewRange(view: CalendarViewKind, anchor: Date): { from: Date; to: Date } {
  switch (view) {
    case 'day': {
      const from = startOfDay(anchor)
      return { from, to: addDays(from, 1) }
    }
    case 'week': {
      const from = startOfWeek(anchor)
      return { from, to: addDays(from, 7) }
    }
    case 'month': {
      const from = startOfWeek(startOfMonth(anchor))
      return { from, to: addDays(from, MONTH_GRID_WEEKS * 7) }
    }
    case 'year': {
      const from = new Date(anchor.getFullYear(), 0, 1)
      return { from, to: new Date(anchor.getFullYear() + 1, 0, 1) }
    }
  }
}

/** Steps the anchor one unit of the view back (-1) or forward (+1). */
export function shiftAnchor(view: CalendarViewKind, anchor: Date, direction: -1 | 1): Date {
  switch (view) {
    case 'day': return addDays(anchor, direction)
    case 'week': return addDays(anchor, 7 * direction)
    case 'month': return addMonths(anchor, direction)
    case 'year': return addMonths(anchor, 12 * direction)
  }
}

// --- Events --------------------------------------------------------------------------------

/** An event with real dates. `end` is exclusive for all-day events. */
export interface NormalizedEvent {
  event: CalendarEventInfo
  start: Date
  end: Date
  allDay: boolean
}

/** Reads the event's times; null when they cannot be read (such an event is skipped, never shown wrong). */
export function normalizeEvent(event: CalendarEventInfo): NormalizedEvent | null {
  if (event.allDay) {
    const start = parseDayKey(event.start)
    const end = parseDayKey(event.end)
    if (!start || !end) return null
    return { event, start, end: end > start ? end : addDays(start, 1), allDay: true }
  }
  const start = new Date(event.start)
  const end = new Date(event.end)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  return { event, start, end: end < start ? start : end, allDay: false }
}

export function normalizeEvents(events: CalendarEventInfo[]): NormalizedEvent[] {
  const out: NormalizedEvent[] = []
  for (const event of events) {
    const normalized = normalizeEvent(event)
    if (normalized) out.push(normalized)
  }
  return out
}

/** True when the event touches the calendar day. A zero-length event counts on the day it starts. */
export function eventOnDay(item: NormalizedEvent, day: Date): boolean {
  const from = startOfDay(day)
  const to = addDays(from, 1)
  if (item.end.getTime() === item.start.getTime()) return item.start >= from && item.start < to
  return item.start < to && item.end > from
}

/** Events per day (`YYYY-MM-DD`) for the days in `[from, to)`, all-day first, then by start time. */
export function groupByDay(items: NormalizedEvent[], from: Date, to: Date): Map<string, NormalizedEvent[]> {
  const map = new Map<string, NormalizedEvent[]>()
  for (let day = startOfDay(from); day < to; day = addDays(day, 1)) map.set(toDayKey(day), [])
  for (const item of items) {
    const first = item.start > from ? startOfDay(item.start) : startOfDay(from)
    for (let day = first; day < to && day < addDays(item.end, item.end > item.start ? 0 : 1); day = addDays(day, 1)) {
      if (eventOnDay(item, day)) map.get(toDayKey(day))?.push(item)
    }
  }
  for (const list of map.values()) {
    list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || a.event.title.localeCompare(b.event.title))
  }
  return map
}

/** A timed event placed in a day column. Minutes count from midnight; `column` of `columns` splits the width. */
export interface PlacedEvent {
  item: NormalizedEvent
  startMinute: number
  endMinute: number
  column: number
  columns: number
}

/** Places the day's timed events: clips them to the day and puts overlapping ones side by side. */
export function layoutDay(items: NormalizedEvent[], day: Date): PlacedEvent[] {
  const dayStart = startOfDay(day)
  const dayEnd = addDays(dayStart, 1)
  const clipped = items
    .filter((item) => !item.allDay && eventOnDay(item, day))
    .map((item) => {
      const startMinute = Math.max(0, Math.round((Math.max(item.start.getTime(), dayStart.getTime()) - dayStart.getTime()) / 60_000))
      const rawEnd = Math.round((Math.min(item.end.getTime(), dayEnd.getTime()) - dayStart.getTime()) / 60_000)
      return { item, startMinute, endMinute: Math.min(MINUTES_PER_DAY, Math.max(rawEnd, startMinute + MIN_EVENT_MINUTES)) }
    })
    .sort((a, b) => a.startMinute - b.startMinute || b.endMinute - a.endMinute)

  const placed: PlacedEvent[] = []
  let cluster: PlacedEvent[] = []
  let clusterEnd = -1
  let columnEnds: number[] = []

  const closeCluster = (): void => {
    for (const entry of cluster) entry.columns = columnEnds.length
    placed.push(...cluster)
    cluster = []
    columnEnds = []
    clusterEnd = -1
  }

  for (const entry of clipped) {
    if (cluster.length > 0 && entry.startMinute >= clusterEnd) closeCluster()
    let column = columnEnds.findIndex((end) => end <= entry.startMinute)
    if (column < 0) {
      column = columnEnds.length
      columnEnds.push(entry.endMinute)
    } else {
      columnEnds[column] = entry.endMinute
    }
    clusterEnd = Math.max(clusterEnd, entry.endMinute)
    cluster.push({ ...entry, column, columns: 1 })
  }
  closeCluster()
  return placed
}

/** Number of events per day, for the year view's density marks. */
export function countByDay(groups: Map<string, NormalizedEvent[]>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const [key, list] of groups) if (list.length > 0) counts.set(key, list.length)
  return counts
}

// --- Quick navigator -----------------------------------------------------------------------

/**
 * Reads what a person types into "jump to date": `2026-12-24`, `24.12.2026`, `24.12.` (this year),
 * `heute`/`today`, `morgen`/`tomorrow`, `gestern`/`yesterday`. Returns null for anything else,
 * including dates that do not exist (31.02.).
 */
export function parseJumpInput(text: string, today: Date): Date | null {
  const value = text.trim().toLowerCase()
  if (value === '') return null
  if (value === 'heute' || value === 'today') return startOfDay(today)
  if (value === 'morgen' || value === 'tomorrow') return addDays(startOfDay(today), 1)
  if (value === 'gestern' || value === 'yesterday') return addDays(startOfDay(today), -1)
  const iso = parseDayKey(value)
  if (iso) return iso
  const german = /^(\d{1,2})\.(\d{1,2})\.(\d{4})?$/.exec(value)
  if (german) return realDate(german[3] ? Number(german[3]) : today.getFullYear(), Number(german[2]), Number(german[1]))
  return null
}
