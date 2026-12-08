// CalendarAccountStore — per-vault persistence of connected calendar accounts
// (`data/calendar/accounts/<vaultId>.json`) via the shared KeyedJsonFileStore.

import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import { CalendarAccountLimitError, CalendarAccountNotFoundError } from './errors.js'
import type { CalendarAccount, CalendarProviderId } from './types.js'

export const MAX_CALENDAR_ACCOUNTS_PER_VAULT = 10

export interface CreateCalendarAccountInput {
  provider: CalendarProviderId
  name: string
}

export interface ICalendarAccountStore {
  listByVault(vaultId: string): Promise<CalendarAccount[]>
  get(vaultId: string, accountId: string): Promise<CalendarAccount | null>
  create(vaultId: string, input: CreateCalendarAccountInput): Promise<CalendarAccount>
  remove(vaultId: string, accountId: string): Promise<void>
  /** Flags (or clears) that the account's sign-in has to be renewed. */
  setNeedsReauth(vaultId: string, accountId: string, needsReauth: boolean): Promise<CalendarAccount>
  /** Drops every account of a vault (vault deletion). */
  deleteAllForVault(vaultId: string): Promise<void>
}

function parseAccounts(value: unknown): CalendarAccount[] | null {
  return Array.isArray(value) ? (value as CalendarAccount[]) : null
}

export class CalendarAccountStore implements ICalendarAccountStore {
  private readonly store: KeyedJsonFileStore<CalendarAccount[]>

  constructor(dataDir: string) {
    const baseDir = join(dataDir, 'calendar', 'accounts')
    this.store = new KeyedJsonFileStore<CalendarAccount[]>((vaultId) => join(baseDir, `${vaultId}.json`), [], parseAccounts)
  }

  async listByVault(vaultId: string): Promise<CalendarAccount[]> {
    return this.store.read(vaultId)
  }

  async get(vaultId: string, accountId: string): Promise<CalendarAccount | null> {
    return (await this.store.read(vaultId)).find((a) => a.id === accountId) ?? null
  }

  async create(vaultId: string, input: CreateCalendarAccountInput): Promise<CalendarAccount> {
    const account: CalendarAccount = {
      id: randomBytes(6).toString('hex'),
      vaultId,
      provider: input.provider,
      name: input.name,
      needsReauth: false,
      createdAt: new Date().toISOString(),
    }
    await this.store.mutate(vaultId, (current) => {
      if (current.length >= MAX_CALENDAR_ACCOUNTS_PER_VAULT) throw new CalendarAccountLimitError(vaultId, MAX_CALENDAR_ACCOUNTS_PER_VAULT)
      return [...current, account]
    })
    return account
  }

  async remove(vaultId: string, accountId: string): Promise<void> {
    await this.store.mutate(vaultId, (current) => {
      if (!current.some((a) => a.id === accountId)) throw new CalendarAccountNotFoundError(vaultId, accountId)
      return current.filter((a) => a.id !== accountId)
    })
  }

  async setNeedsReauth(vaultId: string, accountId: string, needsReauth: boolean): Promise<CalendarAccount> {
    let updated: CalendarAccount | undefined
    await this.store.mutate(vaultId, (current) => {
      const index = current.findIndex((a) => a.id === accountId)
      const existing = current[index]
      if (index < 0 || !existing) throw new CalendarAccountNotFoundError(vaultId, accountId)
      updated = { ...existing, needsReauth }
      return current.map((a, i) => (i === index && updated ? updated : a))
    })
    if (!updated) throw new CalendarAccountNotFoundError(vaultId, accountId)
    return updated
  }

  async deleteAllForVault(vaultId: string): Promise<void> {
    await this.store.write(vaultId, [])
  }
}
