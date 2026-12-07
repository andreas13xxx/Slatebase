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
