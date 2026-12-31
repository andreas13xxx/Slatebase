// GoogleCalendarProvider — reads calendars and events through the Google Calendar API v3.
// The host is a constant; the calendar id is URL-encoded into the path, never used as a URL.

import { CalendarProviderError } from '../errors.js'
import { describeFetchFailure } from '../../mail-import/oauth/mail-oauth-service.js'
import type { ProviderCalendar, ProviderEvent, ProviderEventPage } from '../types.js'
import type { ICalendarProvider } from './calendar-provider.js'

const API_BASE = 'https://www.googleapis.com/calendar/v3'
const REQUEST_TIMEOUT_MS = 15_000
const PAGE_SIZE = 250
const MAX_PAGES = 4
const MAX_TEXT = 4000

interface GoogleCalendarListItem {
  id?: unknown
  summary?: unknown
  summaryOverride?: unknown
  backgroundColor?: unknown
  primary?: unknown
  accessRole?: unknown
}

interface GoogleEventTime {
  date?: unknown
  dateTime?: unknown
}

interface GoogleEvent {
  id?: unknown
  status?: unknown
  summary?: unknown
  description?: unknown
  location?: unknown
  htmlLink?: unknown
  start?: GoogleEventTime
  end?: GoogleEventTime
}

function str(value: unknown, max = MAX_TEXT): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/** Only an http(s) link is passed on; anything else would end up in an `href`. */
function safeLink(value: unknown): string {
  const text = str(value, 2048)
  return /^https:\/\//i.test(text) ? text : ''
}

function eventTime(time: GoogleEventTime | undefined): { value: string; allDay: boolean } | null {
  if (!time) return null
  if (typeof time.dateTime === 'string') return { value: time.dateTime, allDay: false }
  if (typeof time.date === 'string') return { value: time.date, allDay: true }
  return null
}

export class GoogleCalendarProvider implements ICalendarProvider {
  constructor(private readonly fetchFn: typeof fetch = fetch) {}

  async listCalendars(accessToken: string): Promise<ProviderCalendar[]> {
    const body = await this.get(accessToken, `${API_BASE}/users/me/calendarList?minAccessRole=reader&maxResults=250`)
    const items = Array.isArray((body as { items?: unknown }).items) ? ((body as { items: GoogleCalendarListItem[] }).items) : []
    const out: ProviderCalendar[] = []
    for (const item of items) {
      const id = str(item.id, 512)
      if (!id) continue
      out.push({
        id,
        name: str(item.summaryOverride, 200) || str(item.summary, 200) || id,
        color: /^#[0-9a-fA-F]{6}$/.test(str(item.backgroundColor, 7)) ? str(item.backgroundColor, 7) : '',
        primary: item.primary === true,
      })
    }
    return out
  }

  async listEvents(accessToken: string, calendarId: string, fromIso: string, toIso: string): Promise<ProviderEventPage> {
    // A dot segment would be resolved by the URL parser and leave the `/calendars/<id>/events` path.
    if (calendarId === '.' || calendarId === '..') throw new CalendarProviderError('Invalid calendar id')
    const out: ProviderEvent[] = []
    let pageToken = ''
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const url = new URL(`${API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`)
      url.searchParams.set('timeMin', fromIso)
      url.searchParams.set('timeMax', toIso)
      url.searchParams.set('singleEvents', 'true')
      url.searchParams.set('orderBy', 'startTime')
      url.searchParams.set('maxResults', String(PAGE_SIZE))
      if (pageToken) url.searchParams.set('pageToken', pageToken)
      const body = (await this.get(accessToken, url.toString())) as { items?: GoogleEvent[]; nextPageToken?: unknown }
      for (const item of Array.isArray(body.items) ? body.items : []) {
        if (item.status === 'cancelled') continue
        const start = eventTime(item.start)
        const end = eventTime(item.end)
        const id = str(item.id, 1024)
        if (!id || !start || !end) continue
        out.push({
          id,
          title: str(item.summary, 500),
          start: start.value,
          end: end.value,
          allDay: start.allDay,
          location: str(item.location, 500),
          description: str(item.description),
          htmlLink: safeLink(item.htmlLink),
        })
      }
      pageToken = typeof body.nextPageToken === 'string' ? body.nextPageToken : ''
      if (!pageToken) break
    }
    // Still a next page after the last one we read: the range holds more than MAX_PAGES x PAGE_SIZE events.
    return { events: out, truncated: pageToken !== '' }
  }

  private async get(accessToken: string, url: string): Promise<unknown> {
    let response: Response
    try {
      response = await this.fetchFn(url, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      const reason = describeFetchFailure(error)
      throw new CalendarProviderError(`Google Calendar could not be read: ${reason}`)
    }
    let body: unknown = {}
    try {
      body = await response.json()
    } catch {
      /* non-JSON body */
    }
    if (!response.ok) {
      const detail = (body as { error?: { message?: unknown } }).error?.message
      const reason = typeof detail === 'string' && detail ? detail.slice(0, 300) : `HTTP ${response.status}`
      throw new CalendarProviderError(`Google Calendar refused the request: ${reason}`)
    }
    return body
  }
}
