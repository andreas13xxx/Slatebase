import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PreferencesStore } from './preferences-store.js'
import { saveVaultSettingsSchema } from './validation.js'
import type { ILogger } from '../logger/index.js'

function createMockLogger(): ILogger {
  return { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
}

describe('hiddenCalendars vault setting', () => {
  let dataDir: string
  let store: PreferencesStore

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'preferences-hidden-calendars-'))
    store = new PreferencesStore(dataDir, createMockLogger())
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it('is empty by default', async () => {
    expect((await store.getVaultSettings('user-1', 'vault-1')).hiddenCalendars).toEqual([])
  })

  it('is stored per user and per vault and survives other changes', async () => {
    await store.saveVaultSettings('user-1', 'vault-1', { hiddenCalendars: ['a:work'] })
    await store.saveVaultSettings('user-1', 'vault-1', { zoom: 1.25 })
    expect((await store.getVaultSettings('user-1', 'vault-1')).hiddenCalendars).toEqual(['a:work'])
    expect((await store.getVaultSettings('user-1', 'vault-2')).hiddenCalendars).toEqual([])
    expect((await store.getVaultSettings('user-2', 'vault-1')).hiddenCalendars).toEqual([])
  })

  it('is validated by the request schema', () => {
    expect(saveVaultSettingsSchema.safeParse({ hiddenCalendars: ['a:work'] }).success).toBe(true)
    expect(saveVaultSettingsSchema.safeParse({ hiddenCalendars: 'a:work' }).success).toBe(false)
    expect(saveVaultSettingsSchema.safeParse({ hiddenCalendars: [1] }).success).toBe(false)
  })
})
