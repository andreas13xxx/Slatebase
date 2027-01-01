// CalendarAccountStore — per-user persistence of connected calendar accounts
// (`data/calendar/accounts/<userId>.json`) via the shared KeyedJsonFileStore.

import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore, type JsonFileInspection } from '../shared/json-file-store.js'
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
  /** Reads a user's accounts without a fallback: a missing file is told apart from an unreadable or corrupt one. */
  inspectOwner(ownerId: string): Promise<JsonFileInspection<CalendarAccount[]>>
  /** Users that have an accounts file (may be empty). A directory that cannot be listed yields none. */
  listOwnerIds(): Promise<string[]>
  /**
   * Removes the accounts with these ids in one locked write and returns the ids actually removed. Ids that are not
   * there are ignored; with `confirm`, an id is dropped only if `confirm(id)` still says so inside the lock.
   */
  removeAccounts(ownerId: string, accountIds: readonly string[], confirm?: (accountId: string) => Promise<boolean>): Promise<string[]>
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
  private readonly baseDir: string

  constructor(dataDir: string, private readonly logger?: ILogger) {
    const baseDir = join(dataDir, 'calendar', 'accounts')
    this.baseDir = baseDir
    this.store = new KeyedJsonFileStore<CalendarAccount[]>((ownerId) => join(baseDir, `${ownerId}.json`), [], parseAccounts)
  }

  async listByOwner(ownerId: string): Promise<CalendarAccount[]> {
    return this.store.read(ownerId)
  }

  async inspectOwner(ownerId: string): Promise<JsonFileInspection<CalendarAccount[]>> {
    return this.store.inspect(ownerId)
  }

  async listOwnerIds(): Promise<string[]> {
    try {
      return (await readdir(this.baseDir)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
    } catch (error: unknown) {
      // ENOENT is normal (no account yet); anything else means the accounts could not be listed at all.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn('Calendar account directory could not be listed', { reason: error instanceof Error ? error.message : String(error) })
      }
      return []
    }
  }

  async removeAccounts(ownerId: string, accountIds: readonly string[], confirm?: (accountId: string) => Promise<boolean>): Promise<string[]> {
    const removed: string[] = []
    if (accountIds.length === 0) return removed
    await this.store.mutate(ownerId, async (current) => {
      removed.length = 0
      for (const account of current) {
        if (accountIds.includes(account.id) && (!confirm || (await confirm(account.id)))) removed.push(account.id)
      }
      return current.filter((a) => !removed.includes(a.id))
    })
    return removed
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
