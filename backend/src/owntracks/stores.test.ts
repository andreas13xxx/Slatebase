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
  it('returns defaults, patches and sanitizes a damaged file', async () => {
    const s = new OwnTracksConfigStore(() => root, logger)
    expect(await s.get(V)).toEqual(DEFAULT_OWNTRACKS_CONFIG)
    expect((await s.patch(V, { minStayMinutes: 30 })).minStayMinutes).toBe(30)
    await writeFile(path.join(root, '.slatebase', 'owntracks.json'), JSON.stringify({ folder: '../x', minStayMinutes: -4 }))
    const again = await new OwnTracksConfigStore(() => root, logger).get(V)
    expect(again.folder).toBe(DEFAULT_OWNTRACKS_CONFIG.folder)
    expect(again.minStayMinutes).toBe(DEFAULT_OWNTRACKS_CONFIG.minStayMinutes)
  })
})
