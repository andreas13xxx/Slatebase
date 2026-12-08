import { describe, it, expect } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CalendarOAuthProviderStore, CALENDAR_OAUTH_APP_SECRET_MODULE_ID } from './provider-settings-store.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'

function memorySecrets(): IModuleSecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  const k = (v: string, m: string, e: string) => `${v}|${m}|${e}`
  return {
    data,
    getSecret: async (v, m, e) => data.get(k(v, m, e)) ?? null,
    setSecret: async (v, m, e, value) => { data.set(k(v, m, e), value) },
    deleteSecret: async (v, m, e) => { data.delete(k(v, m, e)) },
  }
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-oauth-apps-'))
  const secrets = memorySecrets()
  return { store: new CalendarOAuthProviderStore(dir, secrets), secrets }
}

describe('CalendarOAuthProviderStore (per vault)', () => {
  it('keeps the secret in the secret store under the vault and never in the view', async () => {
    const { store, secrets } = await setup()
    await store.set('v1', 'google', 'id-1', 'secret-1')
    expect(secrets.data.get(`v1|${CALENDAR_OAUTH_APP_SECRET_MODULE_ID}|google`)).toBe('secret-1')
    const view = await store.view('v1', 'google')
    expect(view).toEqual({ provider: 'google', clientId: 'id-1', secretSet: true })
    expect(JSON.stringify(view)).not.toContain('secret-1')
    expect(await store.getCredentials('v1', 'google')).toEqual({ clientId: 'id-1', clientSecret: 'secret-1' })
  })

  it('isolates vaults from each other', async () => {
    const { store } = await setup()
    await store.set('v1', 'google', 'id-1', 'secret-1')
    expect(await store.getCredentials('v2', 'google')).toBeNull()
    expect(await store.view('v2', 'google')).toEqual({ provider: 'google', clientId: '', secretSet: false })
  })

  it('keeps the stored secret when none is sent, and removes everything on an empty client id', async () => {
    const { store } = await setup()
    await store.set('v1', 'google', 'id-1', 'secret-1')
    await store.set('v1', 'google', 'id-2')
    expect(await store.getCredentials('v1', 'google')).toEqual({ clientId: 'id-2', clientSecret: 'secret-1' })
    await store.set('v1', 'google', '')
    expect(await store.view('v1', 'google')).toEqual({ provider: 'google', clientId: '', secretSet: false })
  })

  it('has no credentials without a secret', async () => {
    const { store } = await setup()
    await store.set('v1', 'google', 'id-1')
    expect(await store.getCredentials('v1', 'google')).toBeNull()
  })

  it('drops one vault on delete and leaves the others', async () => {
    const { store, secrets } = await setup()
    await store.set('v1', 'google', 'id-1', 'secret-1')
    await store.set('v2', 'google', 'id-2', 'secret-2')
    await store.deleteAllForVault('v1')
    expect(await store.view('v1', 'google')).toEqual({ provider: 'google', clientId: '', secretSet: false })
    expect(secrets.data.has(`v1|${CALENDAR_OAUTH_APP_SECRET_MODULE_ID}|google`)).toBe(false)
    expect(await store.getCredentials('v2', 'google')).not.toBeNull()
  })
})
