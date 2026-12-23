import { describe, expect, it, vi } from 'vitest'
import { OwnTracksService, dayFilePath } from './service.js'
import { generateToken, hashToken, tokenMatches } from './token.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IGeocoder } from '../timeline/geocoder.js'
import type { IOwnTracksConfigStore, IOwnTracksSecrets, IPointStore, OwnTracksConfig, OwnTracksPoint } from './types.js'

type ServiceNames = ConstructorParameters<typeof OwnTracksService>[0]['placeNames']

const V = 'abcdef012345'
// 2026-03-10 12:00:00 UTC
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0) / 1000

function setup(opts: { files?: Record<string, string>; readFails?: string[]; config?: Partial<OwnTracksConfig>; names?: ServiceNames } = {}) {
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
    ...(opts.names ? { placeNames: opts.names } : {}),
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
    expect(writes).toEqual([
      file,
      'OwnTracks/Übersicht/2026-W11.md',
      'OwnTracks/Übersicht/2026-03.md',
      'OwnTracks/Übersicht/2026.md',
    ])
    expect(changed).toHaveBeenCalledWith(V, writes)
    await service.writeDay(V, '2026-03-10')
    expect(writes).toHaveLength(4)
  })

  it('leaves an unreadable file alone and reports it', async () => {
    const file = dayFilePath(DEFAULT_OWNTRACKS_CONFIG.folder, '2026-03-10')
    const { service, writes } = setup({ readFails: [file] })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(writes.filter((w) => !w.includes('/Übersicht/'))).toEqual([])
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

  it('starts a day with the place of the day before and writes a track file', async () => {
    const { service, files } = setup()
    const D1 = Date.UTC(2026, 2, 9, 20, 0, 0) / 1000
    const D2 = Date.UTC(2026, 2, 10, 6, 0, 0) / 1000
    // Yesterday evening: at home. Today: the first points already on the way.
    await service.ingest(V, loc(D1, 52.5, 13.4), undefined)
    await service.ingest(V, loc(D2, 52.5, 13.4), undefined)
    await service.ingest(V, loc(D2 + 120, 52.52, 13.42), undefined)
    await service.ingest(V, loc(D2 + 240, 52.54, 13.44), undefined)
    await service.flush()
    const text = files.get(dayFilePath('OwnTracks', '2026-03-10')) ?? ''
    expect(text).toMatch(/\| 00:00–06:\d\d \| 📍/)
    expect(text).toContain('geojson: [[OwnTracks/2026/03/2026-03-10.geojson]]')
    expect(JSON.parse(files.get('OwnTracks/2026/03/2026-03-10.geojson') ?? '{}').features.length).toBeGreaterThan(0)
  })

  it('runs a finished day on to 23:59 but leaves today open', async () => {
    const { service, files } = setup()
    const past = Date.UTC(2026, 2, 9, 10, 0, 0) / 1000
    await service.ingest(V, loc(past), undefined)
    await service.ingest(V, loc(past + 3600), undefined)
    await service.ingest(V, loc(T0), undefined)
    await service.ingest(V, loc(T0 + 1800), undefined)
    await service.flush()
    expect(files.get(dayFilePath('OwnTracks', '2026-03-09')) ?? '').toContain('–23:59 |')
    expect(files.get(dayFilePath('OwnTracks', '2026-03-10')) ?? '').not.toContain('–23:59 |')
  })

  it('writes a week, month and year overview with a table, the top places and a map', async () => {
    const { service, files } = setup()
    for (let i = 0; i < 4; i++) await service.ingest(V, loc(T0 + i * 1800, 52.5, 13.4), 'ph')
    await service.flush()
    const week = files.get('OwnTracks/Übersicht/2026-W11.md') ?? ''
    expect(week).toContain('owntracks: true')
    expect(week).toContain('overview: week')
    expect(week).toContain('[[OwnTracks/2026/03/2026-03-10\\|Di 10.03.]]')
    expect(week).toContain('```leaflet')
    expect(week).toContain('| 📍')
    expect(files.get('OwnTracks/Übersicht/2026-03.md')).toContain('# März 2026')
    expect(files.get('OwnTracks/Übersicht/2026.md')).toContain('[[OwnTracks/Übersicht/2026-03\\|Mär]]')
  })

  it('leaves an overview that is somebody else\'s note alone', async () => {
    const { service, files } = setup({ files: { 'OwnTracks/Übersicht/2026-03.md': '# Meine Notiz\n' } })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/Übersicht/2026-03.md')).toBe('# Meine Notiz\n')
    expect((await service.getStatus(V)).lastError).toContain('eigene Notiz')
  })

  it('counts a point that arrives later for a past day in the overview', async () => {
    const { service, files } = setup()
    const past = Date.UTC(2026, 2, 9, 10, 0, 0) / 1000
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/Übersicht/2026-W11.md')).not.toContain('2026-03-09\\|')
    await service.ingest(V, loc(past), 'ph')
    await service.ingest(V, loc(past + 3600), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/Übersicht/2026-W11.md')).toContain('2026-03-09\\|')
  })
})

describe('OwnTracksService: routes and place names', () => {
  const FILE = dayFilePath('OwnTracks', '2026-03-10')
  const MIN = 60

  /** Stay A (30 min), a way, stay B (30 min). */
  async function feedDay(service: OwnTracksService) {
    const feed = (tst: number, lat: number, lon: number) => service.ingest(V, loc(tst, lat, lon), 'ph')
    await feed(T0, 52.5, 13.4)
    await feed(T0 + 30 * MIN, 52.5, 13.4)
    await feed(T0 + 35 * MIN, 52.52, 13.42)
    await feed(T0 + 40 * MIN, 52.54, 13.44)
    await feed(T0 + 60 * MIN, 52.6, 13.5)
    await feed(T0 + 90 * MIN, 52.6, 13.5)
  }

  it('writes the ways as geojson and links it from the map', async () => {
    const { service, files } = setup()
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    const geo = JSON.parse(files.get(FILE.replace(/\.md$/, '.geojson')) ?? 'null')
    expect(geo.features).toHaveLength(1)
    expect(geo.features[0].geometry.coordinates[0]).toEqual([13.4, 52.5])
    expect(files.get(FILE)).toContain(`geojson: [[${FILE.replace(/\.md$/, '.geojson')}]]`)
  })

  it('writes no geojson when routes are off', async () => {
    const { service, files } = setup({ config: { routes: false } })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect(files.has(FILE.replace(/\.md$/, '.geojson'))).toBe(false)
    expect(files.get(FILE)).not.toContain('geojson:')
  })

  function names(reverse: IGeocoder['reverse'], cached: Record<string, string> = {}) {
    const cache = { load: async () => ({ ...cached }), merge: vi.fn(async (_v: string, add: Record<string, string>) => void Object.assign(cached, add)) }
    const geocoder: IGeocoder = { reverse, nearby: async () => [] }
    return { cache, names: { getGeocoder: async () => ({ kind: 'osm' as const, geocoder }), cache } }
  }

  it('looks up unnamed stays in the background, caches them and rewrites the day', async () => {
    const reverse = vi.fn(async () => ({ name: 'Café Mitte', address: '', country: 'de' }))
    const { cache, names: deps } = names(reverse)
    const { service, files } = setup({ config: { placeNames: true }, names: deps })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    await vi.waitFor(() => expect(files.get(FILE)).toContain('Café Mitte'))
    expect(reverse).toHaveBeenCalledTimes(2)
    expect(cache.merge).toHaveBeenCalledWith(V, { 'osm:52.5000,13.4000': 'Café Mitte', 'osm:52.6000,13.5000': 'Café Mitte' })
  })

  it('does not ask again for a spot the cache knows, an empty answer included', async () => {
    const reverse = vi.fn(async () => null)
    const { names: deps } = names(reverse, { 'osm:52.5000,13.4000': 'Zuhause-Bäckerei', 'osm:52.6000,13.5000': '' })
    const { service, files } = setup({ config: { placeNames: true }, names: deps })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect(reverse).not.toHaveBeenCalled()
    expect(files.get(FILE)).toContain('Zuhause-Bäckerei')
  })

  it('never looks up when the setting is off', async () => {
    const reverse = vi.fn(async () => null)
    const { names: deps } = names(reverse)
    const { service } = setup({ names: deps })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect(reverse).not.toHaveBeenCalled()
  })

  it('says so in the status when no service is chosen', async () => {
    const { service } = setup({ config: { placeNames: true }, names: { getGeocoder: async () => null, cache: { load: async () => ({}), merge: async () => undefined } } })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect((await service.getStatus(V)).lastError).toContain('kein Namensdienst')
  })
})
