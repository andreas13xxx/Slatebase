// MailImportStatusStore — per-user persistence of last-run status per config

import { join } from 'node:path'
import { KeyedJsonFileStore, type JsonFileInspection } from '../shared/json-file-store.js'
import type { MailImportRunStatus, MailImportStatusMap } from './types.js'

function parseStatusMap(value: unknown): MailImportStatusMap | null {
  if (typeof value !== 'object' || value === null) return null
  return value as MailImportStatusMap
}

export interface IMailImportStatusStore {
  getStatus(ownerId: string, configId: string): Promise<MailImportRunStatus | null>
  setStatus(ownerId: string, status: MailImportRunStatus): Promise<void>
  /** Reads a user's statuses without a fallback: a missing file is told apart from an unreadable or corrupt one. */
  inspectOwner(ownerId: string): Promise<JsonFileInspection<MailImportStatusMap>>
  /** Forgets the status of the given accounts in one locked write. */
  removeStatuses(ownerId: string, configIds: readonly string[]): Promise<void>
  /** Forgets the status of every account of a user. */
  clearOwner(ownerId: string): Promise<void>
}

export class MailImportStatusStore implements IMailImportStatusStore {
  private readonly store: KeyedJsonFileStore<MailImportStatusMap>

  constructor(dataDir: string) {
    this.store = new KeyedJsonFileStore<MailImportStatusMap>(
      (ownerId) => join(dataDir, 'mail-import', 'status', `${ownerId}.json`),
      {},
      parseStatusMap,
    )
  }

  async inspectOwner(ownerId: string): Promise<JsonFileInspection<MailImportStatusMap>> {
    return this.store.inspect(ownerId)
  }

  async removeStatuses(ownerId: string, configIds: readonly string[]): Promise<void> {
    if (configIds.length === 0) return
    await this.store.mutate(ownerId, (current) => {
      const next = { ...current }
      for (const id of configIds) delete next[id]
      return next
    })
  }

  async getStatus(ownerId: string, configId: string): Promise<MailImportRunStatus | null> {
    const map = await this.store.read(ownerId)
    return map[configId] ?? null
  }

  async setStatus(ownerId: string, status: MailImportRunStatus): Promise<void> {
    await this.store.mutate(ownerId, (current) => ({ ...current, [status.configId]: status }))
  }

  async clearOwner(ownerId: string): Promise<void> {
    await this.store.write(ownerId, {})
  }
}
