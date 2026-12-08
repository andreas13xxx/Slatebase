/**
 * Colours of calendars. A provider colour wins; without one a stable hue is derived from the
 * calendar's key, so two calendars of one account stay apart.
 *
 * @module components/calendar/calendarColors
 */

import type { CalendarInfo } from '../../api'

export function calendarKey(accountId: string, calendarId: string): string {
  return `${accountId}:${calendarId}`
}

function hashHue(key: string): number {
  let hash = 0
  for (let i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) % 360
  return hash
}

/** `#rrggbb` from the provider, else an `hsl()` string. */
export function colorOfCalendar(calendar: CalendarInfo): string {
  if (/^#[0-9a-fA-F]{6}$/.test(calendar.color)) return calendar.color
  return `hsl(${hashHue(calendarKey(calendar.accountId, calendar.id))} 55% 45%)`
}
