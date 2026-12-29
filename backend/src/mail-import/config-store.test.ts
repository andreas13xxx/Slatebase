import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MailImportConfigStore, MAX_CONFIGS_PER_OWNER } from './config-store.js'
import { MailImportConfigNotFoundError, MailImportConfigLimitExceededError } from './errors.js'
import type { CreateMailImportConfigInput } from './validation.js'

function makeInput(overrides: Partial<CreateMailImportConfigInput> = {}): CreateMailImportConfigInput {
  return {
    vaultId: 'target-vault',
    name: 'Personal Inbox',
    host: 'imap.example.invalid',
    port: 993,
    secure: true,
    username: 'user@example.invalid',
    password: 'unused-in-config-store',
    mailbox: 'INBOX',
    targetFolder: 'Mail',
    intervalMinutes: 15,
    enabled: true,
    ...overrides,
  }
}

describe('MailImportConfigStore', () => {
  let dataDir: string
  let store: MailImportConfigStore

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), 'mail-import-config-'))
    store = new MailImportConfigStore(dataDir)
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it('starts empty for an owner with no configs', async () => {
    expect(await store.listByOwner('user-1')).toEqual([])
  })

  it('creates a config with a generated id and the target vault', async () => {
    const config = await store.create('user-1', makeInput({ vaultId: 'v-a' }))
    expect(config.id).toMatch(/^[0-9a-f]{12}$/)
    expect(config.vaultId).toBe('v-a')
  })

  it('keeps configs for different owners isolated', async () => {
    await store.create('user-1', makeInput({ name: 'A' }))
    await store.create('user-2', makeInput({ name: 'B' }))

    expect((await store.listByOwner('user-1')).map((c) => c.name)).toEqual(['A'])
    expect((await store.listByOwner('user-2')).map((c) => c.name)).toEqual(['B'])
  })

  it('updates a config, including its target vault', async () => {
    const config = await store.create('user-1', makeInput())
    const updated = await store.update('user-1', config.id, { intervalMinutes: 60, enabled: false, vaultId: 'v-b' })
    expect(updated.intervalMinutes).toBe(60)
    expect(updated.enabled).toBe(false)
    expect(updated.vaultId).toBe('v-b')
  })

  it('throws when updating or removing a config that does not exist', async () => {
    await expect(store.update('user-1', 'missing', { enabled: false })).rejects.toThrow(MailImportConfigNotFoundError)
    await expect(store.remove('user-1', 'missing')).rejects.toThrow(MailImportConfigNotFoundError)
  })

  it('does not let one owner touch the config of another', async () => {
    const config = await store.create('user-1', makeInput())
    await expect(store.update('user-2', config.id, { enabled: false })).rejects.toThrow(MailImportConfigNotFoundError)
  })

  it('enforces the maximum number of configs per owner', async () => {
    for (let i = 0; i < MAX_CONFIGS_PER_OWNER; i++) {
      await store.create('user-1', makeInput({ name: `Account ${i}` }))
    }
    await expect(store.create('user-1', makeInput({ name: 'One too many' }))).rejects.toThrow(MailImportConfigLimitExceededError)
  })

  it('lists owner IDs that have at least one config', async () => {
    await store.create('user-1', makeInput())
    expect(await store.listOwnerIdsWithConfigs()).toEqual(['user-1'])
  })

  it('disables every account that targets a deleted vault and leaves the others', async () => {
    const hit = await store.create('user-1', makeInput({ vaultId: 'gone' }))
    const other = await store.create('user-1', makeInput({ vaultId: 'kept', name: 'Other' }))
    await store.disableForVault('gone')
    expect((await store.get('user-1', hit.id))?.enabled).toBe(false)
    expect((await store.get('user-1', other.id))?.enabled).toBe(true)
  })

  it('removes all configs of an owner', async () => {
    await store.create('user-1', makeInput())
    await store.create('user-2', makeInput())
    await store.removeAllForOwner('user-1')
    expect(await store.listByOwner('user-1')).toEqual([])
    expect(await store.listByOwner('user-2')).toHaveLength(1)
  })

  it('imports configs without duplicating existing ids', async () => {
    const existing = await store.create('user-1', makeInput())
    await store.importConfigs('user-1', [existing, { ...existing, id: 'aaaaaaaaaaaa', name: 'Moved' }])
    const names = (await store.listByOwner('user-1')).map((c) => c.name).sort()
    expect(names).toEqual(['Moved', 'Personal Inbox'])
  })
})
