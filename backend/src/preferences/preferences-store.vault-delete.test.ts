import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PreferencesStore } from './preferences-store.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('PreferencesStore vault deletion', () => {
  let dataDir: string
  let store: PreferencesStore

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), 'prefs-del-'))
    store = new PreferencesStore(dataDir, logger)
  })
  afterEach(async () => { await rm(dataDir, { recursive: true, force: true }) })

  it('removes the vault from every user file without being told the users', async () => {
    await store.saveVaultSettings('u1', 'v1', { saveAudioAttachment: true })
    await store.saveVaultSettings('u2', 'v1', { saveAudioAttachment: true })
    await store.saveVaultSettings('u2', 'v2', { saveAudioAttachment: true })
    await store.deleteVaultSettingsEverywhere('v1')
    expect((await store.getVaultSettings('u1', 'v1')).saveAudioAttachment).toBe(false)
    expect((await store.getVaultSettings('u2', 'v1')).saveAudioAttachment).toBe(false)
    expect((await store.getVaultSettings('u2', 'v2')).saveAudioAttachment).toBe(true)
  })

  it('does nothing when the users folder does not exist', async () => {
    await expect(store.deleteVaultSettingsEverywhere('v1')).resolves.toBeUndefined()
  })

  it('does not create or rewrite files of users without an entry', async () => {
    await store.saveVaultSettings('u1', 'v2', { saveAudioAttachment: true })
    const file = path.join(dataDir, 'users', 'u1-preferences.json')
    const before = await readFile(file, 'utf-8')
    await store.deleteVaultSettings('v1', ['u1', 'ghost'])
    expect(await readFile(file, 'utf-8')).toBe(before)
    expect((await readdir(path.join(dataDir, 'users'))).sort()).toEqual(['u1-preferences.json'])
  })

  it('continues with later users when one removal fails, then reports the failed user', async () => {
    await store.saveVaultSettings('u1', 'v1', { saveAudioAttachment: true })
    await store.saveVaultSettings('u2', 'v1', { saveAudioAttachment: true })
    const inner = (store as unknown as { store: { mutate: (key: string, fn: never) => Promise<unknown> } }).store
    const real = inner.mutate.bind(inner)
    inner.mutate = (key, fn) => (key === 'u1' ? Promise.reject(new Error('disk full')) : real(key, fn))

    await expect(store.deleteVaultSettings('v1', ['u1', 'u2'])).rejects.toThrow(/u1: disk full/)
    expect((await store.getVaultSettings('u2', 'v1')).saveAudioAttachment).toBe(false)
    expect((await store.getVaultSettings('u1', 'v1')).saveAudioAttachment).toBe(true)
  })
})
