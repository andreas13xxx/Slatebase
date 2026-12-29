import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateCalendarToOwners } from './migrate-to-owner.js'
import { CalendarAccountStore } from './account-store.js'
import { CalendarOAuthProviderStore } from './oauth/provider-settings-store.js'
import { CALENDAR_SECRET_MODULE_ID } from './oauth/providers.js'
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

describe('migrateCalendarToOwners', () => {
  let dir: string
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn> }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'calendar-migrate-'))
    vi.clearAllMocks()
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  function build(vaults: Record<string, { ownerId?: string }>) {
    const secrets = memorySecrets()
    const accounts = new CalendarAccountStore(dir)
    const oauthProviders = new CalendarOAuthProviderStore(dir, secrets)
    const run = () => migrateCalendarToOwners({
      dataDir: dir, accounts, oauthProviders, secretStore: secrets, logger,
      vaultRegistry: { findById: (id: string) => (vaults[id] ? { id, ...vaults[id] } : undefined) } as never,
    })
    return { secrets, accounts, oauthProviders, run }
  }

  it('moves accounts, tokens and the OAuth app to the owner and drops the old keys', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' } })
    const account = await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'me@example.invalid' })
    await t.secrets.setSecret('aaaaaaaaaaaa', CALENDAR_SECRET_MODULE_ID, account.id, 'refresh')
    await t.oauthProviders.set('aaaaaaaaaaaa', 'google', 'cid', 'csecret')

    expect(await t.run()).toBe(1)

    const moved = await t.accounts.listByOwner('u1')
    expect(moved.map((a) => a.name)).toEqual(['me@example.invalid'])
    expect(moved[0]?.ownerId).toBe('u1')
    expect(await t.secrets.getSecret('u1', CALENDAR_SECRET_MODULE_ID, account.id)).toBe('refresh')
    expect(await t.oauthProviders.getCredentials('u1', 'google')).toEqual({ clientId: 'cid', clientSecret: 'csecret' })
    expect(await t.accounts.listByOwner('aaaaaaaaaaaa')).toEqual([])
    expect(await t.secrets.getSecret('aaaaaaaaaaaa', CALENDAR_SECRET_MODULE_ID, account.id)).toBeNull()
    expect(await exists(join(dir, 'calendar', 'accounts', 'aaaaaaaaaaaa.json'))).toBe(false)
  })

  it('finishes a run that stopped after the accounts but before the tokens', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' } })
    const account = await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'me@example.invalid' })
    await t.secrets.setSecret('aaaaaaaaaaaa', CALENDAR_SECRET_MODULE_ID, account.id, 'refresh')
    // the first run got as far as the accounts, then failed
    await t.accounts.importAccounts('u1', [account])
    await t.run()
    expect(await t.secrets.getSecret('u1', CALENDAR_SECRET_MODULE_ID, account.id)).toBe('refresh')
    expect(await t.accounts.listByOwner('u1')).toHaveLength(1)
  })

  it('does not overwrite a token the owner already has', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' } })
    const account = await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'me@example.invalid' })
    await t.secrets.setSecret('aaaaaaaaaaaa', CALENDAR_SECRET_MODULE_ID, account.id, 'old')
    await t.accounts.importAccounts('u1', [account])
    await t.secrets.setSecret('u1', CALENDAR_SECRET_MODULE_ID, account.id, 'newer')
    await t.run()
    expect(await t.secrets.getSecret('u1', CALENDAR_SECRET_MODULE_ID, account.id)).toBe('newer')
  })

  it('merges the same address connected in two vaults of one owner and says so', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' }, bbbbbbbbbbbb: { ownerId: 'u1' } })
    await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'me@example.invalid' })
    await t.accounts.create('bbbbbbbbbbbb', { provider: 'google', name: 'me@example.invalid' })
    await t.run()
    expect(await t.accounts.listByOwner('u1')).toHaveLength(1)
    expect(logger.warn).toHaveBeenCalled()
  })

  it('warns when two vaults used different OAuth apps', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' }, bbbbbbbbbbbb: { ownerId: 'u1' } })
    await t.oauthProviders.set('aaaaaaaaaaaa', 'google', 'one', 's1')
    await t.oauthProviders.set('bbbbbbbbbbbb', 'google', 'two', 's2')
    await t.run()
    expect((await t.oauthProviders.getCredentials('u1', 'google'))?.clientId).toBe('one')
    expect(logger.warn).toHaveBeenCalled()
  })

  it('leaves data of a vault without owner and unknown keys alone', async () => {
    const t = build({ aaaaaaaaaaaa: {} })
    await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'x@example.invalid' })
    await t.accounts.create('u1', { provider: 'google', name: 'y@example.invalid' })
    expect(await t.run()).toBe(0)
    expect(await t.accounts.listByOwner('aaaaaaaaaaaa')).toHaveLength(1)
    expect(await t.accounts.listByOwner('u1')).toHaveLength(1)
    expect(logger.warn).toHaveBeenCalled()
  })

  it('is idempotent', async () => {
    const t = build({ aaaaaaaaaaaa: { ownerId: 'u1' } })
    await t.accounts.create('aaaaaaaaaaaa', { provider: 'google', name: 'me@example.invalid' })
    await t.run()
    expect(await t.run()).toBe(0)
    expect(await t.accounts.listByOwner('u1')).toHaveLength(1)
  })
})
