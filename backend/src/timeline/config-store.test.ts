import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { TimelineConfigStore } from './config-store.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'

const logger: ILogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const VAULT = 'abcdef012345'

describe('TimelineConfigStore (per user)', () => {
  let dir: string
  beforeEach(async () => { dir = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-config-')) })
  afterEach(async () => { await fs.rm(dir, { recursive: true, force: true }) })

  it('returns defaults, then saved values, per user', async () => {
    const store = new TimelineConfigStore(dir, logger)
    expect(await store.get('u1')).toEqual(DEFAULT_TIMELINE_CONFIG)
    await store.patch('u1', { vaultId: VAULT, routes: true })
    await store.patch('u1', { targetFolder: 'Reisen' })
    expect(await store.get('u1')).toEqual({ vaultId: VAULT, targetFolder: 'Reisen', geocoder: 'none', routes: true })
    expect(await store.get('u2')).toEqual(DEFAULT_TIMELINE_CONFIG)
  })

  it('ignores invalid values in the file', async () => {
    await fs.mkdir(path.join(dir, 'timeline', 'config'), { recursive: true })
    await fs.writeFile(path.join(dir, 'timeline/config/u1.json'), JSON.stringify({ vaultId: '../x', targetFolder: '../x', geocoder: 'bing', routes: 'ja' }))
    expect(await new TimelineConfigStore(dir, logger).get('u1')).toEqual(DEFAULT_TIMELINE_CONFIG)
  })

  it('takes the target away from users of a deleted vault only', async () => {
    const store = new TimelineConfigStore(dir, logger)
    await store.patch('u1', { vaultId: VAULT, targetFolder: 'A' })
    await store.patch('u2', { vaultId: '0123456789ab' })
    expect(await store.clearVault(VAULT)).toBe(1)
    expect(await store.get('u1')).toEqual({ ...DEFAULT_TIMELINE_CONFIG, targetFolder: 'A' })
    expect((await store.get('u2')).vaultId).toBe('0123456789ab')
  })

  it('lists and removes users', async () => {
    const store = new TimelineConfigStore(dir, logger)
    expect(await store.listOwnerIds()).toEqual([])
    await store.patch('u1', { routes: true })
    expect(await store.listOwnerIds()).toEqual(['u1'])
    await store.removeOwner('u1')
    expect(await store.listOwnerIds()).toEqual([])
  })

  it('imports settings only for a user without any', async () => {
    const store = new TimelineConfigStore(dir, logger)
    expect(await store.importIfAbsent('u1', { ...DEFAULT_TIMELINE_CONFIG, vaultId: VAULT, targetFolder: 'A' })).toBe(true)
    expect(await store.importIfAbsent('u1', { ...DEFAULT_TIMELINE_CONFIG, vaultId: '0123456789ab', targetFolder: 'B' })).toBe(false)
    expect((await store.get('u1')).targetFolder).toBe('A')
  })
})
