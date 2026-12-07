// Calendar module barrel export

export * from './types.js'
export * from './errors.js'
export { CalendarAccountStore, MAX_CALENDAR_ACCOUNTS_PER_VAULT } from './account-store.js'
export type { ICalendarAccountStore, CreateCalendarAccountInput } from './account-store.js'
export { CalendarCache } from './event-cache.js'
export { CalendarService, parseRange, MAX_RANGE_DAYS, MAX_CALENDARS_PER_QUERY } from './calendar-service.js'
export type { ICalendarService, ICalendarTokenSource, CalendarServiceDeps } from './calendar-service.js'
export type { ICalendarProvider } from './providers/calendar-provider.js'
export { GoogleCalendarProvider } from './providers/google-provider.js'

export { CALENDAR_OAUTH_PROVIDER_DEFS, CALENDAR_OAUTH_CALLBACK_PATH, CALENDAR_SECRET_MODULE_ID, isCalendarProvider } from './oauth/providers.js'
export { CalendarOAuthStateStore } from './oauth/state-store.js'
export { CalendarOAuthProviderStore } from './oauth/provider-settings-store.js'
export type { ICalendarOAuthProviderStore, CalendarOAuthProviderView, CalendarOAuthProviderCredentials } from './oauth/provider-settings-store.js'
export { CalendarOAuthService } from './oauth/calendar-oauth-service.js'
export type { ICalendarOAuthService, CalendarOAuthServiceDeps } from './oauth/calendar-oauth-service.js'
