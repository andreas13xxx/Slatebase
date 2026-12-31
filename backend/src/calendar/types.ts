// Calendar module data models.

/** Calendar providers Slatebase can read from. More (Microsoft, CalDAV) plug in through {@link ICalendarProvider}. */
export const CALENDAR_PROVIDERS = ['google'] as const
export type CalendarProviderId = (typeof CALENDAR_PROVIDERS)[number]

/** A connected calendar account of one user. Tokens live in the secret store, never here. */
export interface CalendarAccount {
  id: string
  ownerId: string
  provider: CalendarProviderId
  /** Display name, the account's address. */
  name: string
  /** True when the provider refused the stored sign-in; the owner has to sign in again. */
  needsReauth: boolean
  createdAt: string
}

/** A calendar as the provider lists it (before it is tied to an account). */
export interface ProviderCalendar {
  id: string
  name: string
  /** Hex colour such as `#9fe1e7`, or empty. */
  color: string
  primary: boolean
}

/** A calendar of a connected account. */
export interface CalendarInfo extends ProviderCalendar {
  accountId: string
}

/**
 * One event. All-day events carry plain dates (`YYYY-MM-DD`, `end` exclusive, as Google reports them);
 * timed events carry RFC 3339 timestamps with offset.
 */
export interface ProviderEvent {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location: string
  description: string
  /** Link to the event at the provider, or empty. */
  htmlLink: string
}

/** One provider answer: the events read, and whether the provider had more than the read limit. */
export interface ProviderEventPage {
  events: ProviderEvent[]
  truncated: boolean
}

export interface CalendarEvent extends ProviderEvent {
  accountId: string
  calendarId: string
}

/** A calendar picked in a query: `accountId` + provider calendar id. */
export interface CalendarRef {
  accountId: string
  calendarId: string
}

/** A failure for one account or calendar that did not stop the others. */
export interface CalendarPartialError {
  accountId: string
  calendarId?: string | undefined
  code: string
  message: string
}
