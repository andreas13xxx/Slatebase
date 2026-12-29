// MailImportStatusStore — per-user persistence of last-run status per config

import { join } from 'node:path'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import type { MailImportRunStatus, MailImportStatusMap } from './types.js'

function parseStatusMap(value: unknown): MailImportStatusMap | null {
  if (typeof value !== 'object' || value === null) return null
  return value as MailImportStatusMap
}

export interface IMailImportStatusStore {
  getStatus(ownerId: string, configId: string): Promise<MailImportRunStatus | null>
  setStatus(ownerId: string, status: MailImportRunStatus): Promise<void>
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
