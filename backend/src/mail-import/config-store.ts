// MailImportConfigStore — per-user persistence of IMAP mail-import configs
//
// One JSON file per user (`data/mail-import/config/<ownerId>.json`) holding
// an array of configs; each config names the vault its notes go to (`vaultId`),
// which the user must own, via the shared KeyedJsonFileStore (atomic writes,
// per-key mutex against concurrent read-modify-write).

import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore, type JsonFileInspection } from '../shared/json-file-store.js'
import { MailImportConfigNotFoundError, MailImportConfigLimitExceededError } from './errors.js'
import type { MailImportConfig } from './types.js'
import type { CreateMailImportConfigInput, UpdateMailImportConfigInput } from './validation.js'

/** Accounts one user can have (across all their vaults). */
export const MAX_CONFIGS_PER_OWNER = 20

export interface CreateOAuthConfigInput {
  /** Vault the notes are written into (owned by the account's owner). */
  vaultId: string
  name: string
  provider: 'google' | 'microsoft'
  username: string
  host: string
  port: number
  secure: boolean
  targetFolder: string
  intervalMinutes: number
}

function parseConfigs(value: unknown): MailImportConfig[] | null {
  return Array.isArray(value) ? (value as MailImportConfig[]) : null
}

export interface IMailImportConfigStore {
  listByOwner(ownerId: string): Promise<MailImportConfig[]>
  get(ownerId: string, configId: string): Promise<MailImportConfig | null>
  create(ownerId: string, input: CreateMailImportConfigInput): Promise<MailImportConfig>
  update(ownerId: string, configId: string, input: UpdateMailImportConfigInput): Promise<MailImportConfig>
  remove(ownerId: string, configId: string): Promise<void>
  /** Creates an account that signs in with OAuth (no password; the token lives in the secret store). */
  createOAuth(ownerId: string, input: CreateOAuthConfigInput): Promise<MailImportConfig>
  /** Flags (or clears) that the account's sign-in has to be renewed. */
  setNeedsReauth(ownerId: string, configId: string, needsReauth: boolean): Promise<MailImportConfig>
  /** All users that have at least one mail-import config — used by the scheduler. */
  listOwnerIdsWithConfigs(): Promise<string[]>
  /** Switches off every account (of any user) that writes into `vaultId`; returns how many were switched off. */
  disableForVault(vaultId: string): Promise<number>
  /** Adds accounts moved over from the old per-vault layout; ids already present are skipped, the limit does not apply. */
  importConfigs(ownerId: string, configs: MailImportConfig[]): Promise<void>
  /** Reads a user's accounts without a fallback: a missing file is told apart from an unreadable or corrupt one. */
  inspectOwner(ownerId: string): Promise<JsonFileInspection<MailImportConfig[]>>
  /**
   * Removes the accounts with these ids in one locked write and returns the ids actually removed. Ids that are not
   * there are ignored; with `confirm`, an id is dropped only if `confirm(id)` still says so inside the lock.
   */
  removeConfigs(ownerId: string, configIds: readonly string[], confirm?: (configId: string) => Promise<boolean>): Promise<string[]>
  /** Removes all accounts of a user and returns them (so their secrets can be removed too). */
  removeAllForOwner(ownerId: string): Promise<MailImportConfig[]>
}

export class MailImportConfigStore implements IMailImportConfigStore {
  private readonly store: KeyedJsonFileStore<MailImportConfig[]>
  private readonly baseDir: string

  constructor(dataDir: string, private readonly logger?: ILogger) {
    this.baseDir = join(dataDir, 'mail-import', 'config')
    this.store = new KeyedJsonFileStore<MailImportConfig[]>(
      (ownerId) => join(this.baseDir, `${ownerId}.json`),
      [],
      parseConfigs,
    )
  }

  async listByOwner(ownerId: string): Promise<MailImportConfig[]> {
    return this.store.read(ownerId)
  }

  async inspectOwner(ownerId: string): Promise<JsonFileInspection<MailImportConfig[]>> {
    return this.store.inspect(ownerId)
  }

  async removeConfigs(ownerId: string, configIds: readonly string[], confirm?: (configId: string) => Promise<boolean>): Promise<string[]> {
    const removed: string[] = []
    if (configIds.length === 0) return removed
    await this.store.mutate(ownerId, async (current) => {
      removed.length = 0
      for (const config of current) {
        if (configIds.includes(config.id) && (!confirm || (await confirm(config.id)))) removed.push(config.id)
      }
      return current.filter((c) => !removed.includes(c.id))
    })
    return removed
  }

  async get(ownerId: string, configId: string): Promise<MailImportConfig | null> {
    const configs = await this.store.read(ownerId)
    return configs.find((c) => c.id === configId) ?? null
  }

  async create(ownerId: string, input: CreateMailImportConfigInput): Promise<MailImportConfig> {
    const now = new Date().toISOString()
    const config: MailImportConfig = {
      id: randomBytes(6).toString('hex'),
      vaultId: input.vaultId,
      name: input.name,
      host: input.host,
      port: input.port,
      secure: input.secure,
      username: input.username,
      mailbox: input.mailbox,
      targetFolder: input.targetFolder,
      intervalMinutes: input.intervalMinutes,
      enabled: input.enabled,
      createdAt: now,
      updatedAt: now,
    }

    await this.store.mutate(ownerId, (current) => {
      if (current.length >= MAX_CONFIGS_PER_OWNER) {
        throw new MailImportConfigLimitExceededError(ownerId, MAX_CONFIGS_PER_OWNER)
      }
      return [...current, config]
    })

    return config
  }

  async createOAuth(ownerId: string, input: CreateOAuthConfigInput): Promise<MailImportConfig> {
    const now = new Date().toISOString()
    const config: MailImportConfig = {
      id: randomBytes(6).toString('hex'),
      vaultId: input.vaultId,
      name: input.name,
      host: input.host,
      port: input.port,
      secure: input.secure,
      username: input.username,
      mailbox: 'INBOX',
      targetFolder: input.targetFolder,
      intervalMinutes: input.intervalMinutes,
      // Same default as a password account (see createMailImportConfigSchema).
      enabled: true,
      authKind: 'oauth',
      provider: input.provider,
      createdAt: now,
      updatedAt: now,
    }
    await this.store.mutate(ownerId, (current) => {
      if (current.length >= MAX_CONFIGS_PER_OWNER) {
        throw new MailImportConfigLimitExceededError(ownerId, MAX_CONFIGS_PER_OWNER)
      }
      return [...current, config]
    })
    return config
  }

  async setNeedsReauth(ownerId: string, configId: string, needsReauth: boolean): Promise<MailImportConfig> {
    let updated: MailImportConfig | undefined
    await this.store.mutate(ownerId, (current) => {
      const index = current.findIndex((c) => c.id === configId)
      if (index === -1) throw new MailImportConfigNotFoundError(ownerId, configId)
      const { needsReauth: _old, ...rest } = current[index]!
      updated = needsReauth ? { ...rest, needsReauth: true } : rest
      const next = [...current]
      next[index] = updated
      return next
    })
    return updated!
  }

  async update(ownerId: string, configId: string, input: UpdateMailImportConfigInput): Promise<MailImportConfig> {
    let updated: MailImportConfig | undefined

    await this.store.mutate(ownerId, (current) => {
      const index = current.findIndex((c) => c.id === configId)
      if (index === -1) {
        throw new MailImportConfigNotFoundError(ownerId, configId)
      }
      const existing = current[index]!
      updated = {
        ...existing,
        ...(input.vaultId !== undefined && { vaultId: input.vaultId }),
        ...(input.name !== undefined && { name: input.name }),
        ...(input.host !== undefined && { host: input.host }),
        ...(input.port !== undefined && { port: input.port }),
        ...(input.secure !== undefined && { secure: input.secure }),
        ...(input.username !== undefined && { username: input.username }),
        ...(input.mailbox !== undefined && { mailbox: input.mailbox }),
        ...(input.targetFolder !== undefined && { targetFolder: input.targetFolder }),
        ...(input.intervalMinutes !== undefined && { intervalMinutes: input.intervalMinutes }),
        ...(input.enabled !== undefined && { enabled: input.enabled }),
        updatedAt: new Date().toISOString(),
      }
      const next = [...current]
      next[index] = updated
      return next
    })

    return updated!
  }

  async remove(ownerId: string, configId: string): Promise<void> {
    await this.store.mutate(ownerId, (current) => {
      const exists = current.some((c) => c.id === configId)
      if (!exists) {
        throw new MailImportConfigNotFoundError(ownerId, configId)
      }
      return current.filter((c) => c.id !== configId)
    })
  }

  async listOwnerIdsWithConfigs(): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(this.baseDir)
    } catch (error: unknown) {
      // ENOENT is normal (no account yet); anything else means the accounts could not be listed at all.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger?.warn('Mail-import config directory could not be listed', { reason: error instanceof Error ? error.message : String(error) })
      }
      return []
    }
    return files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
  }

  async disableForVault(vaultId: string): Promise<number> {
    let disabled = 0
    for (const ownerId of await this.listOwnerIdsWithConfigs()) {
      await this.store.mutate(ownerId, (current) => {
        if (!current.some((c) => c.vaultId === vaultId && c.enabled)) return current
        const now = new Date().toISOString()
        return current.map((c) => {
          if (c.vaultId !== vaultId || !c.enabled) return c
          disabled++
          return { ...c, enabled: false, updatedAt: now }
        })
      })
    }
    return disabled
  }

  async removeAllForOwner(ownerId: string): Promise<MailImportConfig[]> {
    let removed: MailImportConfig[] = []
    await this.store.mutate(ownerId, (current) => {
      removed = current
      return []
    })
    return removed
  }

  async importConfigs(ownerId: string, configs: MailImportConfig[]): Promise<void> {
    if (configs.length === 0) return
    await this.store.mutate(ownerId, (current) => {
      const known = new Set(current.map((c) => c.id))
      return [...current, ...configs.filter((c) => !known.has(c.id))]
    })
  }
}
