// ImportedMessageStore — remembers which mails of an account were already
// written to the vault, by Message-ID, so the mail view can mark them and a
// click-import does not silently create a second note. The poll import writes
// here too: one record, one format.

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'

/** Oldest ids are dropped beyond this; far above any realistic single mailbox in practice. */
export const MAX_REMEMBERED_MESSAGES = 20_000

interface ImportedData {
  messageIds: string[]
}

function parseImportedData(value: unknown): ImportedData | null {
  if (typeof value !== 'object' || value === null) return null
  const ids = (value as { messageIds?: unknown }).messageIds
  if (!Array.isArray(ids)) return null
  return { messageIds: ids.filter((id): id is string => typeof id === 'string') }
}

export interface IImportedMessageStore {
  /** All remembered Message-IDs of one account. */
  getAll(ownerId: string, configId: string): Promise<Set<string>>
  /** Remembers ids; empty ids are ignored. */
  addMany(ownerId: string, configId: string, messageIds: string[]): Promise<void>
  /** Forgets everything remembered for an account (the account was removed). */
  clear(ownerId: string, configId: string): Promise<void>
}

export class ImportedMessageStore implements IImportedMessageStore {
  private readonly store: KeyedJsonFileStore<ImportedData>

  constructor(dataDir: string) {
    this.store = new KeyedJsonFileStore<ImportedData>(
      // Hashed: the config id is route input and must never shape a path.
      (key) => join(dataDir, 'mail-import', 'imported', `${key}.json`),
      { messageIds: [] },
      parseImportedData,
    )
  }

  private key(ownerId: string, configId: string): string {
    return createHash('sha256').update(`${ownerId}\0${configId}`).digest('hex').slice(0, 32)
  }

  async getAll(ownerId: string, configId: string): Promise<Set<string>> {
    const data = await this.store.read(this.key(ownerId, configId))
    return new Set(data.messageIds)
  }

  async addMany(ownerId: string, configId: string, messageIds: string[]): Promise<void> {
    const fresh = [...new Set(messageIds.filter((id) => id.length > 0))]
    if (fresh.length === 0) return
    const freshSet = new Set(fresh)
    await this.store.mutate(this.key(ownerId, configId), (current) => {
      const merged = [...current.messageIds.filter((id) => !freshSet.has(id)), ...fresh]
      return { messageIds: merged.slice(-MAX_REMEMBERED_MESSAGES) }
    })
  }

  async clear(ownerId: string, configId: string): Promise<void> {
    await this.store.mutate(this.key(ownerId, configId), () => ({ messageIds: [] }))
  }
}
