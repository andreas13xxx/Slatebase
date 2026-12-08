// CalendarService — lists the calendars and events of a vault's connected accounts.
// One failing account never hides the others: errors come back next to the data.

import { CalendarAccountNotFoundError, CalendarAuthExpiredError, CalendarRangeError } from './errors.js'
import type { ICalendarAccountStore } from './account-store.js'
import type { CalendarCache } from './event-cache.js'
import type { ICalendarProvider } from './providers/calendar-provider.js'
import type { CalendarAccount, CalendarEvent, CalendarInfo, CalendarPartialError, CalendarProviderId, CalendarRef } from './types.js'

/** Longest window a single query may span (a year view plus slack). */
export const MAX_RANGE_DAYS = 400
export const MAX_CALENDARS_PER_QUERY = 40
const DAY_MS = 86_400_000

/** Hands out a valid access token for an account; throws {@link CalendarAuthExpiredError} when the sign-in is gone. */
export interface ICalendarTokenSource {
  getAccessToken(vaultId: string, account: CalendarAccount): Promise<string>
}

export interface ICalendarService {
  listAccounts(vaultId: string): Promise<CalendarAccount[]>
  listCalendars(vaultId: string): Promise<{ calendars: CalendarInfo[]; errors: CalendarPartialError[] }>
  listEvents(vaultId: string, query: { from: string; to: string; calendars: CalendarRef[] }): Promise<{ events: CalendarEvent[]; errors: CalendarPartialError[] }>
  /** Removes an account and what is cached for it. */
  removeAccount(vaultId: string, accountId: string): Promise<void>
}

export interface CalendarServiceDeps {
  accounts: ICalendarAccountStore
  providers: Readonly<Record<CalendarProviderId, ICalendarProvider>>
  tokens: ICalendarTokenSource
  cache: CalendarCache
  /** Called after an account is removed (drops tokens and stored secrets). */
  onAccountRemoved?: (vaultId: string, accountId: string) => Promise<void> | void
}

function toError(accountId: string, calendarId: string | undefined, error: unknown): CalendarPartialError {
  const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'CALENDAR_PROVIDER_FAILED'
  const message = error instanceof Error ? error.message : 'The calendar could not be read'
  return { accountId, calendarId, code, message }
}

/** Parses and checks a `[from, to)` window of ISO timestamps. */
export function parseRange(from: string, to: string): { fromIso: string; toIso: string } {
  const start = Date.parse(from)
  const end = Date.parse(to)
  if (Number.isNaN(start) || Number.isNaN(end)) throw new CalendarRangeError('from and to must be valid timestamps')
  if (end <= start) throw new CalendarRangeError('to must be after from')
  if (end - start > MAX_RANGE_DAYS * DAY_MS) throw new CalendarRangeError(`The window may not be longer than ${MAX_RANGE_DAYS} days`)
  return { fromIso: new Date(start).toISOString(), toIso: new Date(end).toISOString() }
}

export class CalendarService implements ICalendarService {
  constructor(private readonly deps: CalendarServiceDeps) {}

  listAccounts(vaultId: string): Promise<CalendarAccount[]> {
    return this.deps.accounts.listByVault(vaultId)
  }

  async listCalendars(vaultId: string): Promise<{ calendars: CalendarInfo[]; errors: CalendarPartialError[] }> {
    const accounts = await this.deps.accounts.listByVault(vaultId)
    const calendars: CalendarInfo[] = []
    const errors: CalendarPartialError[] = []
    await Promise.all(accounts.map(async (account) => {
      if (account.needsReauth) {
        errors.push(toError(account.id, undefined, new CalendarAuthExpiredError()))
        return
      }
      try {
        const list = await this.deps.cache.getOrLoad(`${vaultId}:${account.id}:calendars`, async () => {
          const token = await this.deps.tokens.getAccessToken(vaultId, account)
          return this.deps.providers[account.provider].listCalendars(token)
        })
        for (const item of list) calendars.push({ ...item, accountId: account.id })
      } catch (error) {
        errors.push(toError(account.id, undefined, error))
      }
    }))
    return { calendars, errors }
  }

  async listEvents(vaultId: string, query: { from: string; to: string; calendars: CalendarRef[] }): Promise<{ events: CalendarEvent[]; errors: CalendarPartialError[] }> {
    const { fromIso, toIso } = parseRange(query.from, query.to)
    if (query.calendars.length > MAX_CALENDARS_PER_QUERY) throw new CalendarRangeError(`At most ${MAX_CALENDARS_PER_QUERY} calendars per request`)
    const accounts = new Map((await this.deps.accounts.listByVault(vaultId)).map((a) => [a.id, a]))
    const events: CalendarEvent[] = []
    const errors: CalendarPartialError[] = []
    await Promise.all(query.calendars.map(async (ref) => {
      const account = accounts.get(ref.accountId)
      if (!account) {
        errors.push(toError(ref.accountId, ref.calendarId, new CalendarAccountNotFoundError(vaultId, ref.accountId)))
        return
      }
      if (account.needsReauth) {
        errors.push(toError(account.id, ref.calendarId, new CalendarAuthExpiredError()))
        return
      }
      try {
        const list = await this.deps.cache.getOrLoad(`${vaultId}:${account.id}:events:${ref.calendarId}:${fromIso}:${toIso}`, async () => {
          const token = await this.deps.tokens.getAccessToken(vaultId, account)
          return this.deps.providers[account.provider].listEvents(token, ref.calendarId, fromIso, toIso)
        })
        for (const item of list) events.push({ ...item, accountId: account.id, calendarId: ref.calendarId })
      } catch (error) {
        errors.push(toError(account.id, ref.calendarId, error))
      }
    }))
    events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start) || a.title.localeCompare(b.title))
    return { events, errors }
  }

  async removeAccount(vaultId: string, accountId: string): Promise<void> {
    await this.deps.accounts.remove(vaultId, accountId)
    this.deps.cache.invalidate(`${vaultId}:${accountId}:`)
    await this.deps.onAccountRemoved?.(vaultId, accountId)
  }
}
