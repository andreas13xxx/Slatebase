import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { OwnTracksConfigStore } from './config-store.js'
import { MAX_POINTS_PER_DAY, PointStore } from './point-store.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const V = 'abcdef012345'
const D = '2026-03-10'

let root: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'ot-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const pt = (tst: number, device = 'ph') => ({ tst, lat: 52.5, lon: 13.4, acc: 10, device })

describe('PointStore', () => {
  it('stores, dedupes and reads back', async () => {
    const s = new PointStore(() => root, logger)
    expect(await s.read(V, D)).toEqual({ points: [], unreadable: 0 })
    expect(await s.append(V, D, pt(100))).toBe('stored')
    expect(await s.append(V, D, pt(100))).toBe('duplicate')
    expect(await s.append(V, D, pt(100, 'other'))).toBe('stored')
    expect(await s.count(V, D)).toBe(2)
    expect((await s.read(V, D)).points).toHaveLength(2)
    // A fresh instance finds the same data on disk.
    expect(await new PointStore(() => root, logger).append(V, D, pt(100))).toBe('duplicate')
  })

  it('starts a new line after a torn last line, so the next point is not lost', async () => {
    const file = path.join(root, '.slatebase', 'owntracks', `${D}.jsonl`)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, '{"t":50,"a":52.5,"o":13.4,"d":"ph"}\n{"t":60,"a":5')
    const s = new PointStore(() => root, logger)
    expect(await s.append(V, D, pt(100))).toBe('stored')
    expect(await s.append(V, D, pt(200))).toBe('stored')
    expect((await s.read(V, D)).points.map((p) => p.tst)).toEqual([50, 100, 200])
  })

  it('counts unreadable lines and keeps going', async () => {
    const s = new PointStore(() => root, logger)
    await s.append(V, D, pt(100))
    const file = path.join(root, '.slatebase', 'owntracks', `${D}.jsonl`)
    const text = await readFile(file, 'utf8')
    await writeFile(file, `garbage\n${text}`)
    const r = await new PointStore(() => root, logger).read(V, D)
    expect(r.points).toHaveLength(1)
    expect(r.unreadable).toBe(1)
  })

  it('refuses a bad date and a full day', async () => {
    const s = new PointStore(() => root, logger)
    await expect(s.append(V, '../etc', pt(1))).rejects.toThrow()
    for (let i = 0; i < MAX_POINTS_PER_DAY; i++) await s.append(V, D, pt(1000 + i))
    expect(await s.append(V, D, pt(999999))).toBe('limit')
  }, 60_000)

  it('throws when the day file is not readable as a file', async () => {
    await mkdir(path.join(root, '.slatebase', 'owntracks', `${D}.jsonl`), { recursive: true })
    await expect(new PointStore(() => root, logger).read(V, D)).rejects.toThrow()
  })
})

describe('OwnTracksConfigStore', () => {
  const OWNER = '3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b'
  const ownerOf = (vaultId: string): string | null => (vaultId === V ? OWNER : null)

  it('returns defaults, patches and sanitizes a damaged file', async () => {
    const s = new OwnTracksConfigStore(root, ownerOf, logger)
    expect(await s.getByOwner(OWNER)).toEqual(DEFAULT_OWNTRACKS_CONFIG)
    expect((await s.patchByOwner(OWNER, { minStayMinutes: 30, vaultId: V })).minStayMinutes).toBe(30)
    await writeFile(path.join(root, 'owntracks', 'config', `${OWNER}.json`), JSON.stringify({ vaultId: V, folder: '../x', minStayMinutes: -4 }))
    const again = await new OwnTracksConfigStore(root, ownerOf, logger).getByOwner(OWNER)
    expect(again.folder).toBe(DEFAULT_OWNTRACKS_CONFIG.folder)
    expect(again.minStayMinutes).toBe(DEFAULT_OWNTRACKS_CONFIG.minStayMinutes)
    expect(again.vaultId).toBe(V)
  })

  it('answers for a vault with its owner\'s settings only while it is the target', async () => {
    const s = new OwnTracksConfigStore(root, ownerOf, logger)
    await s.patchByOwner(OWNER, { vaultId: V, folder: 'Orte' })
    expect((await s.get(V)).folder).toBe('Orte')
    await s.patchByOwner(OWNER, { vaultId: null })
    expect(await s.get(V)).toEqual(DEFAULT_OWNTRACKS_CONFIG)
    expect(await s.get('000000000000')).toEqual(DEFAULT_OWNTRACKS_CONFIG)
  })

  it('takes a deleted vault away from its users, imports only into empty settings and removes an owner', async () => {
    const s = new OwnTracksConfigStore(root, ownerOf, logger)
    expect(await s.importIfAbsent(OWNER, { ...DEFAULT_OWNTRACKS_CONFIG, vaultId: V })).toBe(true)
    expect(await s.importIfAbsent(OWNER, { ...DEFAULT_OWNTRACKS_CONFIG, vaultId: null })).toBe(false)
    expect(await s.clearVault(V)).toBe(1)
    expect((await s.getByOwner(OWNER)).vaultId).toBeNull()
    await s.removeOwner(OWNER)
    expect(await s.listOwnerIds()).toEqual([])
  })
})
