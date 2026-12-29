// CalendarAccountStore — per-user persistence of connected calendar accounts
// (`data/calendar/accounts/<userId>.json`) via the shared KeyedJsonFileStore.

import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import { CalendarAccountLimitError, CalendarAccountNotFoundError } from './errors.js'
import type { CalendarAccount, CalendarProviderId } from './types.js'

export const MAX_CALENDAR_ACCOUNTS_PER_OWNER = 10

export interface CreateCalendarAccountInput {
  provider: CalendarProviderId
  name: string
}

export interface ICalendarAccountStore {
  listByOwner(ownerId: string): Promise<CalendarAccount[]>
  get(ownerId: string, accountId: string): Promise<CalendarAccount | null>
  create(ownerId: string, input: CreateCalendarAccountInput): Promise<CalendarAccount>
  remove(ownerId: string, accountId: string): Promise<void>
  /** Flags (or clears) that the account's sign-in has to be renewed. */
  setNeedsReauth(ownerId: string, accountId: string, needsReauth: boolean): Promise<CalendarAccount>
  /** Drops every account of a user (user deletion). */
  deleteAllForOwner(ownerId: string): Promise<void>
  /** Adds already existing accounts (migration); an id that is already there is skipped. Returns the ones added. */
  importAccounts(ownerId: string, accounts: CalendarAccount[]): Promise<CalendarAccount[]>
}

function parseAccounts(value: unknown): CalendarAccount[] | null {
  return Array.isArray(value) ? (value as CalendarAccount[]) : null
}

export class CalendarAccountStore implements ICalendarAccountStore {
  private readonly store: KeyedJsonFileStore<CalendarAccount[]>

  constructor(dataDir: string) {
    const baseDir = join(dataDir, 'calendar', 'accounts')
    this.store = new KeyedJsonFileStore<CalendarAccount[]>((ownerId) => join(baseDir, `${ownerId}.json`), [], parseAccounts)
  }

  async listByOwner(ownerId: string): Promise<CalendarAccount[]> {
    return this.store.read(ownerId)
  }

  async get(ownerId: string, accountId: string): Promise<CalendarAccount | null> {
    return (await this.store.read(ownerId)).find((a) => a.id === accountId) ?? null
  }

  async create(ownerId: string, input: CreateCalendarAccountInput): Promise<CalendarAccount> {
    const account: CalendarAccount = {
      id: randomBytes(6).toString('hex'),
      ownerId,
      provider: input.provider,
      name: input.name,
      needsReauth: false,
      createdAt: new Date().toISOString(),
    }
    await this.store.mutate(ownerId, (current) => {
      if (current.length >= MAX_CALENDAR_ACCOUNTS_PER_OWNER) throw new CalendarAccountLimitError(ownerId, MAX_CALENDAR_ACCOUNTS_PER_OWNER)
      return [...current, account]
    })
    return account
  }

  async remove(ownerId: string, accountId: string): Promise<void> {
    await this.store.mutate(ownerId, (current) => {
      if (!current.some((a) => a.id === accountId)) throw new CalendarAccountNotFoundError(accountId)
      return current.filter((a) => a.id !== accountId)
    })
  }

  async setNeedsReauth(ownerId: string, accountId: string, needsReauth: boolean): Promise<CalendarAccount> {
    let updated: CalendarAccount | undefined
    await this.store.mutate(ownerId, (current) => {
      const index = current.findIndex((a) => a.id === accountId)
      const existing = current[index]
      if (index < 0 || !existing) throw new CalendarAccountNotFoundError(accountId)
      updated = { ...existing, needsReauth }
      return current.map((a, i) => (i === index && updated ? updated : a))
    })
    if (!updated) throw new CalendarAccountNotFoundError(accountId)
    return updated
  }

  async importAccounts(ownerId: string, accounts: CalendarAccount[]): Promise<CalendarAccount[]> {
    const added: CalendarAccount[] = []
    await this.store.mutate(ownerId, (current) => {
      added.length = 0
      for (const account of accounts) {
        if (current.some((a) => a.id === account.id) || added.some((a) => a.id === account.id)) continue
        added.push({ ...account, ownerId })
      }
      return [...current, ...added]
    })
    return added
  }

  async deleteAllForOwner(ownerId: string): Promise<void> {
    await this.store.write(ownerId, [])
  }
}
