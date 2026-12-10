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

describe('explorerSearchFilter vault setting', () => {
  let dataDir: string
  let store: PreferencesStore

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'preferences-explorer-filter-'))
    store = new PreferencesStore(dataDir, createMockLogger())
  })

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true })
  })

  it('is off by default', async () => {
    expect((await store.getVaultSettings('user-1', 'vault-1')).explorerSearchFilter).toBe(false)
  })

  it('is stored per user and per vault', async () => {
    await store.saveVaultSettings('user-1', 'vault-1', { explorerSearchFilter: true })
    expect((await store.getVaultSettings('user-1', 'vault-1')).explorerSearchFilter).toBe(true)
    expect((await store.getVaultSettings('user-1', 'vault-2')).explorerSearchFilter).toBe(false)
    expect((await store.getVaultSettings('user-2', 'vault-1')).explorerSearchFilter).toBe(false)
  })

  it('survives a change of another setting', async () => {
    await store.saveVaultSettings('user-1', 'vault-1', { explorerSearchFilter: true })
    await store.saveVaultSettings('user-1', 'vault-1', { zoom: 1.25 })
    expect((await store.getVaultSettings('user-1', 'vault-1')).explorerSearchFilter).toBe(true)
  })

  it('is accepted as a boolean by the request schema and kept after parsing', () => {
    const parsed = saveVaultSettingsSchema.safeParse({ explorerSearchFilter: true })
    expect(parsed.success && parsed.data.explorerSearchFilter).toBe(true)
    expect(saveVaultSettingsSchema.safeParse({ explorerSearchFilter: 'yes' }).success).toBe(false)
  })
})
