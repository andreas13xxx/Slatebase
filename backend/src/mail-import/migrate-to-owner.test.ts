import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateMailImportToOwners } from './migrate-to-owner.js'
import { MailImportConfigStore } from './config-store.js'
import { MailImportStatusStore } from './status-store.js'
import { ImportedMessageStore } from './imported-message-store.js'
import { MailOAuthProviderStore } from './oauth/provider-settings-store.js'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'

function memorySecrets(): IListableModuleSecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  const k = (s: string, m: string, e: string) => `${s}|${m}|${e}`
  return {
    data,
    getSecret: async (s, m, e) => data.get(k(s, m, e)) ?? null,
    setSecret: async (s, m, e, v) => { data.set(k(s, m, e), v) },
    deleteSecret: async (s, m, e) => { data.delete(k(s, m, e)) },
    deleteAll: async (s, m) => { for (const key of [...data.keys()]) if (key.startsWith(`${s}|${m}|`)) data.delete(key) },
  } as IListableModuleSecretStore & { data: Map<string, string> }
}

const exists = (p: string) => access(p).then(() => true, () => false)

describe('migrateMailImportToOwners', () => {
  let dir: string
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mail-migrate-'))
    vi.clearAllMocks()
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  function build(vaults: Record<string, { ownerId?: string }>) {
    const secrets = memorySecrets()
    const configStore = new MailImportConfigStore(dir)
    const statusStore = new MailImportStatusStore(dir)
    const importedStore = new ImportedMessageStore(dir)
    const oauthProviders = new MailOAuthProviderStore(dir, secrets)
    const run = () => migrateMailImportToOwners({
      dataDir: dir, secretStore: secrets, configStore, statusStore, importedStore, oauthProviders, logger,
      vaultRegistry: { findById: (id: string) => (vaults[id] ? { id, ...vaults[id] } : undefined) } as never,
    })
    return { secrets, configStore, statusStore, importedStore, oauthProviders, run }
  }

  async function seedOldVault(t: ReturnType<typeof build>, vaultId: string, name: string) {
    const config = await t.configStore.create(vaultId, {
      vaultId, name, host: 'imap.example.invalid', port: 993, secure: true, username: 'u', password: 'p',
      mailbox: 'INBOX', targetFolder: 'Mail', intervalMinutes: 15, enabled: true,
    })
    await t.secrets.setSecret(vaultId, 'mail-import', config.id, 'imap-pw')
    await t.importedStore.addMany(vaultId, config.id, ['<m1>'])
    await t.statusStore.setStatus(vaultId, { configId: config.id, lastRunAt: '2026-01-01T00:00:00.000Z', lastResult: 'success', lastImportedCount: 1, lastFoundCount: 1 } as never)
    return config
  }

  it('moves configs, secrets, import memory and status to the vault owner and keeps the target vault', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'user-1' } })
    const config = await seedOldVault(t, 'aaaaaaaaaaaa', 'Inbox')

    expect(await t.run()).toBe(1)

    const moved = await t.configStore.listByOwner('user-1')
    expect(moved.map((c) => [c.id, c.vaultId])).toEqual([[config.id, 'aaaaaaaaaaaa']])
    expect(await t.secrets.getSecret('user-1', 'mail-import', config.id)).toBe('imap-pw')
    expect([...(await t.importedStore.getAll('user-1', config.id))]).toEqual(['<m1>'])
    expect((await t.statusStore.getStatus('user-1', config.id))?.lastResult).toBe('success')

    expect(await t.configStore.listByOwner('aaaaaaaaaaaa')).toEqual([])
    expect(await t.secrets.getSecret('aaaaaaaaaaaa', 'mail-import', config.id)).toBeNull()
    expect(await exists(join(dir, 'mail-import', 'config', 'aaaaaaaaaaaa.json'))).toBe(false)
  })

  it('is idempotent: a second run finds nothing to move', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'user-1' } })
    await seedOldVault(t, 'aaaaaaaaaaaa', 'Inbox')
    await t.run()
    expect(await t.run()).toBe(0)
    expect(await t.configStore.listByOwner('user-1')).toHaveLength(1)
  })

  it('merges two vaults of one owner', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'user-1' }, bbbbbbbbbbbb: { ownerId: 'user-1' } })
    await seedOldVault(t, 'aaaaaaaaaaaa', 'A')
    await seedOldVault(t, 'bbbbbbbbbbbb', 'B')
    expect(await t.run()).toBe(2)
    const configs = await t.configStore.listByOwner('user-1')
    expect(configs.map((c) => c.vaultId).sort()).toEqual(['aaaaaaaaaaaa', 'bbbbbbbbbbbb'])
  })

  it('warns when two vaults of one owner used different OAuth apps for a provider', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'user-1' }, bbbbbbbbbbbb: { ownerId: 'user-1' } })
    await t.oauthProviders.set('aaaaaaaaaaaa', 'google', 'id-a', 'secret-a')
    await t.oauthProviders.set('bbbbbbbbbbbb', 'google', 'id-b', 'secret-b')
    await t.run()
    expect(logger.warn).toHaveBeenCalled()
    expect((await t.oauthProviders.getCredentials('user-1', 'google'))?.clientId).toBe('id-a')
  })

  it('leaves data of a vault without an owner alone and says so', async () => {
    const t = build({ aaaaaaaaaaaa: {} })
    await seedOldVault(t, 'aaaaaaaaaaaa', 'Inbox')
    expect(await t.run()).toBe(0)
    expect(logger.warn).toHaveBeenCalled()
    expect(await t.configStore.listByOwner('aaaaaaaaaaaa')).toHaveLength(1)
  })

  it('ignores keys that are no registered vault (already migrated user data)', async () => {
    const t = build({})
    await mkdir(join(dir, 'mail-import', 'config'), { recursive: true })
    await writeFile(join(dir, 'mail-import', 'config', 'user-1.json'), '{}')
    expect(await t.run()).toBe(0)
    expect(await exists(join(dir, 'mail-import', 'config', 'user-1.json'))).toBe(true)
  })

  it('keeps the old data and logs when copying fails', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'user-1' } })
    await seedOldVault(t, 'aaaaaaaaaaaa', 'Inbox')
    t.secrets.setSecret = async () => { throw new Error('EPERM') }
    expect(await t.run()).toBe(0)
    expect(logger.error).toHaveBeenCalled()
    expect(await t.configStore.listByOwner('aaaaaaaaaaaa')).toHaveLength(1)
  })
})
