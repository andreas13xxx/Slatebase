/**
 * Text for the calendar view: titles, weekday names and event times in the user's locale.
 * Pure functions over `Intl`; nothing here touches the DOM.
 *
 * @module components/calendar/calendarFormat
 */

import { addDays, startOfWeek, type CalendarViewKind, type NormalizedEvent } from './calendarMath'

const cache = new Map<string, Intl.DateTimeFormat>()

function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let found = cache.get(key)
  if (!found) {
    found = new Intl.DateTimeFormat(locale, options)
    cache.set(key, found)
  }
  return found
}

export function weekdayShort(date: Date, locale: string): string {
  return formatter(locale, { weekday: 'short' }).format(date)
}

/** `Monday, 7 December 2026` */
export function dayLong(date: Date, locale: string): string {
  return formatter(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

/** `December 2026` */
export function monthYear(date: Date, locale: string): string {
  return formatter(locale, { month: 'long', year: 'numeric' }).format(date)
}

export function monthName(date: Date, locale: string): string {
  return formatter(locale, { month: 'long' }).format(date)
}

export function timeText(date: Date, locale: string): string {
  return formatter(locale, { hour: '2-digit', minute: '2-digit' }).format(date)
}

/** `7 – 13 Dec 2026` */
export function rangeText(from: Date, to: Date, locale: string): string {
  return formatter(locale, { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(from, to)
}

/** The heading above a view. */
export function viewTitle(view: CalendarViewKind, anchor: Date, locale: string): string {
  switch (view) {
    case 'day': return dayLong(anchor, locale)
    case 'week': {
      const first = startOfWeek(anchor)
      return rangeText(first, addDays(first, 6), locale)
    }
    case 'month': return monthYear(anchor, locale)
    case 'year': return String(anchor.getFullYear())
  }
}

/** When an event happens, for chips and the details dialog. All-day single days give an empty string. */
export function eventTimeText(item: NormalizedEvent, locale: string): string {
  if (item.allDay) {
    const last = addDays(item.end, -1)
    return last.getTime() > item.start.getTime() ? rangeText(item.start, last, locale) : ''
  }
  const sameDay = item.start.toDateString() === item.end.toDateString()
  if (item.end.getTime() === item.start.getTime()) return timeText(item.start, locale)
  if (sameDay) return `${timeText(item.start, locale)} – ${timeText(item.end, locale)}`
  const full = formatter(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  return `${full.format(item.start)} – ${full.format(item.end)}`
}

/** Hour label of the time grid's left column. */
export function hourText(hour: number, locale: string): string {
  return timeText(new Date(2000, 0, 1, hour), locale)
}
