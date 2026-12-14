import { describe, expect, it, vi } from 'vitest'
import { OwnTracksService, dayFilePath } from './service.js'
import { generateToken, hashToken, tokenMatches } from './token.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IOwnTracksConfigStore, IOwnTracksSecrets, IPointStore, OwnTracksConfig, OwnTracksPoint } from './types.js'

const V = 'abcdef012345'
// 2026-03-10 12:00:00 UTC
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0) / 1000

function setup(opts: { files?: Record<string, string>; readFails?: string[]; config?: Partial<OwnTracksConfig> } = {}) {
  let config: OwnTracksConfig = { ...DEFAULT_OWNTRACKS_CONFIG, timezone: 'UTC', ...opts.config }
  const configStore: IOwnTracksConfigStore = {
    get: async () => config,
    patch: async (_v, p) => (config = { ...config, ...p }),
  }
  const days = new Map<string, OwnTracksPoint[]>()
  const points: IPointStore = {
    append: async (_v, date, p) => {
      const list = days.get(date) ?? []
      if (list.some((x) => x.device === p.device && x.tst === p.tst)) return 'duplicate'
      list.push(p)
      days.set(date, list)
      return 'stored'
    },
    read: async (_v, date) => ({ points: [...(days.get(date) ?? [])], unreadable: 0 }),
    count: async (_v, date) => (days.get(date) ?? []).length,
  }
  let hash: string | null = null
  const secrets: IOwnTracksSecrets = {
    getTokenHash: async () => hash,
    setTokenHash: async (_v, h) => void (hash = h),
    deleteTokenHash: async () => void (hash = null),
  }
  const files = new Map(Object.entries(opts.files ?? {}))
  const writes: string[] = []
  const vault = {
    readText: async (_v: string, p: string) => {
      if (opts.readFails?.includes(p)) throw new Error('EIO')
      return files.get(p) ?? null
    },
    writeText: async (_v: string, p: string, c: string) => {
      files.set(p, c)
      writes.push(p)
    },
  }
  const changed = vi.fn()
  const service = new OwnTracksService({
    config: configStore,
    points,
    secrets,
    vault,
    dailyNotePath: async (_v, date) => `Daily/${date}.md`,
    hooks: { changed },
    now: () => (T0 + 3600) * 1000,
    debounceMs: 10_000_000,
  })
  return { service, files, writes, changed }
}

const loc = (tst: number, lat = 52.5, lon = 13.4) => ({ _type: 'location', tst, lat, lon, acc: 10, tid: 'ph' })

describe('token', () => {
  it('hashes and compares', () => {
    const t = generateToken()
    expect(tokenMatches(t, hashToken(t))).toBe(true)
    expect(tokenMatches(t + 'x', hashToken(t))).toBe(false)
  })
})

describe('OwnTracksService', () => {
  it('verifies the current token only', async () => {
    const { service } = setup()
    expect(await service.verifyToken(V, 'x')).toBe(false)
    const t = await service.createToken(V)
    expect(await service.verifyToken(V, t)).toBe(true)
    const t2 = await service.createToken(V)
    expect(await service.verifyToken(V, t)).toBe(false)
    expect(await service.verifyToken(V, t2)).toBe(true)
    expect((await service.getConfig(V)).tokenSet).toBe(true)
    await service.removeToken(V)
    expect(await service.verifyToken(V, t2)).toBe(false)
    expect(await service.verifyToken(V, 'a'.repeat(500))).toBe(false)
  })

  it('rejects bad settings', async () => {
    const { service } = setup()
    await expect(service.setConfig(V, { folder: '../x' })).rejects.toThrow()
    await expect(service.setConfig(V, { minStayMinutes: 1 })).rejects.toThrow()
    await expect(service.setConfig(V, { maxAccuracyM: 99999 })).rejects.toThrow()
    await expect(service.setConfig(V, { timezone: 'Mars/Base' })).rejects.toThrow()
    expect((await service.setConfig(V, { minStayMinutes: 20 })).minStayMinutes).toBe(20)
  })

  it('counts stored, duplicate, ignored and rejected', async () => {
    const { service } = setup()
    expect(await service.ingest(V, loc(T0), 'ph')).toBe('stored')
    expect(await service.ingest(V, loc(T0), 'ph')).toBe('duplicate')
    expect(await service.ingest(V, { _type: 'lwt' }, 'ph')).toBe('ignored')
    expect(await service.ingest(V, { _type: 'location', lat: 999 }, 'ph')).toBe('invalid')
    const s = await service.getStatus(V)
    expect(s.pointsToday).toBe(1)
    expect(s.rejected.duplicate).toBe(1)
    expect(s.rejected.invalid).toBe(1)
    expect(s.lastDevice).toBe('ph')
  })

  it('keeps the latest requests with raw body and result, newest first', async () => {
    const { service } = setup()
    await service.ingest(V, loc(T0), 'ph')
    await service.ingest(V, { _type: 'location', lat: 999 }, 'ph')
    await service.ingest(V, 'not json', undefined)
    const recent = service.getRecent(V)
    expect(recent.map((m) => m.result)).toEqual(['invalid', 'invalid', 'stored'])
    expect(recent[0]?.raw).toBe('not json')
    expect(recent[0]?.device).toBeNull()
    expect(recent[1]?.raw).toContain('999')
    expect(service.getRecent('other')).toEqual([])
  })

  it('caps the recent list and cuts long bodies', async () => {
    const { service } = setup()
    for (let i = 0; i < 60; i++) await service.ingest(V, { _type: 'lwt', pad: 'x'.repeat(5000) }, 'ph')
    const recent = service.getRecent(V)
    expect(recent).toHaveLength(50)
    expect(recent[0]?.truncated).toBe(true)
    expect(recent[0]?.raw.length).toBe(4000)
  })

  it('writes the day file on flush and not twice for the same content', async () => {
    const { service, files, writes, changed } = setup()
    for (let i = 0; i < 4; i++) await service.ingest(V, loc(T0 + i * 1800), 'ph')
    await service.flush()
    const file = dayFilePath(DEFAULT_OWNTRACKS_CONFIG.folder, '2026-03-10')
    expect(files.get(file)).toContain('<!--ot:start-->')
    expect(writes).toEqual([file])
    expect(changed).toHaveBeenCalledWith(V, [file])
    await service.writeDay(V, '2026-03-10')
    expect(writes).toHaveLength(1)
  })

  it('leaves an unreadable file alone and reports it', async () => {
    const file = dayFilePath(DEFAULT_OWNTRACKS_CONFIG.folder, '2026-03-10')
    const { service, writes } = setup({ readFails: [file] })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(writes).toEqual([])
    expect((await service.getStatus(V)).lastError).toContain('lässt sich nicht lesen')
  })

  it('writes the daily block only when the note exists', async () => {
    const note = 'Daily/2026-03-10.md'
    const a = setup({ config: { dailyNote: true } })
    await a.service.ingest(V, loc(T0), 'ph')
    await a.service.flush()
    expect(a.files.has(note)).toBe(false)

    const b = setup({ config: { dailyNote: true }, files: { [note]: 'Mein Text\n' } })
    await b.service.ingest(V, loc(T0), 'ph')
    await b.service.flush()
    expect(b.files.get(note)).toContain('Mein Text')
    expect(b.files.get(note)).toContain('<!--owntracks:start-->')
  })
})
