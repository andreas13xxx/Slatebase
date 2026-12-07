// ICalendarProvider — what the calendar module needs from one provider. The view only knows
// ProviderEvent, so a new provider (Microsoft, CalDAV) is one more implementation of this.

import type { ProviderCalendar, ProviderEvent } from '../types.js'

export interface ICalendarProvider {
  /** All calendars the account can read. */
  listCalendars(accessToken: string): Promise<ProviderCalendar[]>
  /** Events that overlap `[fromIso, toIso)`, recurring events already expanded. */
  listEvents(accessToken: string, calendarId: string, fromIso: string, toIso: string): Promise<ProviderEvent[]>
}
