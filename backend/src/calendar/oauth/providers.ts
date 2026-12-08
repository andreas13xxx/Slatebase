// Fixed descriptions of the calendar providers that sign in with OAuth. Endpoints and scopes are
// code, not configuration: a vault owner supplies only the client id and secret of an app they
// registered with the provider. Read-only scopes: the calendar view never writes.

import type { CalendarProviderId } from '../types.js'

export interface CalendarOAuthProviderDef {
  authUrl: string
  tokenUrl: string
  scopes: readonly string[]
  /** Extra query parameters on the authorization request. */
  authParams: Readonly<Record<string, string>>
}

export const CALENDAR_OAUTH_PROVIDER_DEFS: Readonly<Record<CalendarProviderId, CalendarOAuthProviderDef>> = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    scopes: ['https://www.googleapis.com/auth/calendar.readonly', 'openid', 'email'],
    // `offline` + `consent` make Google hand out a refresh token every time.
    authParams: { access_type: 'offline', prompt: 'consent' },
  },
}

export function isCalendarProvider(value: unknown): value is CalendarProviderId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CALENDAR_OAUTH_PROVIDER_DEFS, value)
}

/** Path of the SPA page the provider redirects back to. */
export const CALENDAR_OAUTH_CALLBACK_PATH = '/calendar-oauth/callback'

/** Secret-store module id for refresh tokens (entry id = account id). */
export const CALENDAR_SECRET_MODULE_ID = 'calendar'
