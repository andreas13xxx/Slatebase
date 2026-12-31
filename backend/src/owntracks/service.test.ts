import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OwnTracksService, dayFilePath } from './service.js'
import { generateToken, hashToken, tokenMatches } from './token.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IGeocoder } from '../timeline/geocoder.js'
import { KnownPlaceStore } from './place-store.js'
import type { IKnownPlaceStore, IOwnTracksConfigStore, IOwnTracksSecrets, IPointStore, OwnTracksConfig, OwnTracksPoint } from './types.js'

type ServiceNames = ConstructorParameters<typeof OwnTracksService>[0]['placeNames']

const V = 'abcdef012345'
const OWNER = '3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b'
// 2026-03-10 12:00:00 UTC
const T0 = Date.UTC(2026, 2, 10, 12, 0, 0) / 1000

function setup(opts: { files?: Record<string, string>; readFails?: string[]; config?: Partial<OwnTracksConfig>; names?: ServiceNames; places?: IKnownPlaceStore; dates?: string[]; now?: () => number; active?: () => boolean; debounceMs?: number; numberedPins?: (vaultId: string) => Promise<void>; onWarn?: (vaultId: string, message: string) => void } = {}) {
  let config: OwnTracksConfig = { ...DEFAULT_OWNTRACKS_CONFIG, vaultId: V, timezone: 'UTC', ...opts.config }
  const configStore: IOwnTracksConfigStore = {
    get: async () => config,
    patch: async (_v, p) => (config = { ...config, ...p }),
    getByOwner: async () => config,
    patchByOwner: async (_o, p) => (config = { ...config, ...p }),
    clearVault: async () => 0,
    removeOwner: async () => {},
    importIfAbsent: async () => false,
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
    listDates: async () => opts.dates ?? [...days.keys()].sort(),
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
    ownerOfVault: (vaultId) => (vaultId === V ? OWNER : null),
    ownsVault: (ownerId, vaultId) => ownerId === OWNER && vaultId === V,
    points,
    secrets,
    vault,
    dailyNotePath: async (_v, date) => `Daily/${date}.md`,
    ...(opts.names ? { placeNames: opts.names } : {}),
    ...(opts.places ? { places: opts.places } : {}),
    hooks: { changed },
    now: opts.now ?? (() => (T0 + 3600) * 1000),
    ...(opts.active ? { isActive: opts.active } : {}),
    ...(opts.numberedPins ? { numberedPins: opts.numberedPins } : {}),
    ...(opts.onWarn ? { onWarn: opts.onWarn } : {}),
    debounceMs: opts.debounceMs ?? 10_000_000,
  })
  return { service, files, writes, changed, days }
}

const loc = (tst: number, lat = 52.5, lon = 13.4) => ({ _type: 'location', tst, lat, lon, acc: 10, tid: 'ph' })

describe('token', () => {
  it('hashes and compares', () => {
    const t = generateToken()
    expect(tokenMatches(t, hashToken(t))).toBe(true)
    expect(tokenMatches(t + 'x', hashToken(t))).toBe(false)
  })
})

describe('OwnTracksService target vault', () => {
  it('accepts an own vault as target and refuses a foreign one', async () => {
    const { service } = setup({ config: { vaultId: null } })
    expect((await service.setConfig(OWNER, { vaultId: V })).vaultId).toBe(V)
    await expect(service.setConfig(OWNER, { vaultId: '000000000000' })).rejects.toThrow('Vault nicht gefunden')
    expect((await service.setConfig(OWNER, { vaultId: null })).vaultId).toBeNull()
  })

  it('names the target of a user, and refuses without or with a foreign one', async () => {
    const { service } = setup()
    expect(await service.targetOf(OWNER)).toBe(V)
    await expect(service.targetOf('someone-else')).rejects.toThrow('Vault nicht gefunden')
    const none = setup({ config: { vaultId: null } })
    await expect(none.service.targetOf(OWNER)).rejects.toThrow('Wähle zuerst')
  })

  it('resolves a feed address: a user id as it is, an old vault id to its owner, anything else not', () => {
    const { service } = setup()
    expect(service.ownerOfFeedId(OWNER)).toBe(OWNER)
    expect(service.ownerOfFeedId(V)).toBe(OWNER)
    expect(service.ownerOfFeedId('000000000000')).toBeNull()
    expect(service.ownerOfFeedId('../etc')).toBeNull()
  })

  it('writes nothing into a vault that is not the target', async () => {
    const { service, writes, days } = setup({ config: { vaultId: null }, files: { 'OwnTracks/2026/03/2026-03-10.md': '' } })
    days.set('2026-03-10', [{ tst: T0, lat: 52.5, lon: 13.4, acc: 10, device: 'ph' }])
    await service.writeDay(V, '2026-03-10')
    expect(writes).toEqual([])
    expect((await service.getStatus(V)).lastError).toContain('nicht mehr das Ziel')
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
    expect(writes.filter((w) => !w.includes('/pins/'))).toEqual([
      file,
      'OwnTracks/Übersicht/2026-W11.md',
      'OwnTracks/Übersicht/2026-03.md',
      'OwnTracks/Übersicht/2026.md',
    ])
    expect(changed).toHaveBeenCalledWith(V, writes)
    await service.writeDay(V, '2026-03-10')
    expect(writes).toHaveLength(4 + 50)
  })

  it('writes the pin images the tables embed, once', async () => {
    const { service, files } = setup()
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/pins/pin-1.svg')).toContain('>1</text>')
    expect(files.get('OwnTracks/pins/pin-50.svg')).toContain('>50</text>')
  })

  it('sets up the numbered pins and still writes the day when that fails', async () => {
    const pins = vi.fn(async () => { throw new Error('kaputt') })
    const { service, writes } = setup({ numberedPins: pins })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(pins).toHaveBeenCalledWith(V)
    expect(writes).toContain(dayFilePath(DEFAULT_OWNTRACKS_CONFIG.folder, '2026-03-10'))
    expect((await service.getStatus(V)).lastError).toContain('Nummerierte Marker')
  })

  it('leaves an unreadable file alone and reports it', async () => {
    const file = dayFilePath(DEFAULT_OWNTRACKS_CONFIG.folder, '2026-03-10')
    const { service, writes } = setup({ readFails: [file] })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    expect(writes.filter((w) => !w.includes('/Übersicht/') && !w.includes('/pins/'))).toEqual([])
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
    expect(text).toMatch(/\| 00:00–06:\d\d \| !\[\[OwnTracks\/pins\/pin-1\.svg\]\]/)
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
    expect(week).toContain('| ![[OwnTracks/pins/pin-1.svg]]')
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

describe('OwnTracksService: how often overviews are written', () => {
  const WEEK = 'OwnTracks/Übersicht/2026-W11.md'
  const MONTH = 'OwnTracks/Übersicht/2026-03.md'

  it('writes the week at most once an hour and month and year once a day, and loses no point', async () => {
    let nowMs = (T0 + 3600) * 1000
    const { service, files, writes } = setup({ now: () => nowMs })
    await service.ingest(V, loc(T0), 'ph')
    await service.writeDay(V, '2026-03-10')
    expect(writes.filter((w) => w === WEEK)).toHaveLength(1)
    expect(writes.filter((w) => w === MONTH)).toHaveLength(1)

    // Half an hour later: the day is written, the overviews wait.
    nowMs += 30 * 60_000
    await service.ingest(V, loc(T0 + 1800, 52.6, 13.5), 'ph')
    await service.ingest(V, loc(T0 + 3600, 52.6, 13.5), 'ph')
    await service.writeDay(V, '2026-03-10')
    expect(writes.filter((w) => w === WEEK)).toHaveLength(1)

    // After the hour the week follows with everything that came meanwhile; the month still waits.
    nowMs += 31 * 60_000
    await service.writeDay(V, '2026-03-10')
    expect(writes.filter((w) => w === WEEK)).toHaveLength(2)
    expect(writes.filter((w) => w === MONTH)).toHaveLength(1)

    // A shutdown writes what is still waiting.
    await service.ingest(V, loc(T0 + 7200, 52.7, 13.6), 'ph')
    await service.writeDay(V, '2026-03-10')
    await service.flush()
    expect(writes.filter((w) => w === MONTH)).toHaveLength(2)
    expect(files.get(MONTH)).toContain('# März 2026')
  })

  it('writes an overview once per period after a rewrite of many days', async () => {
    const { service, writes } = setup({ dates: ['2026-03-09', '2026-03-10'] })
    await service.ingest(V, loc(T0), 'ph')
    await service.flush()
    const before = writes.filter((w) => w === WEEK).length
    // Two points on another day change the overview, so the rewrite has something to write.
    const past = Date.UTC(2026, 2, 9, 10, 0, 0) / 1000
    await service.ingest(V, loc(past), 'ph')
    await service.ingest(V, loc(past + 3600), 'ph')
    await service.startRewriteAll(V)
    await vi.waitFor(async () => expect((await service.getStatus(V)).rewrite?.running).toBe(false))
    expect(writes.filter((w) => w === WEEK).length - before).toBe(1)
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

  it('shows the cached place name in the overviews and does not cut a long one', async () => {
    const long = 'Restaurant Finkenherd Inselrestaurant (Weserstraße 6A, 34125 Kassel-Wesertor, Hessen)'
    const reverse = vi.fn(async () => null)
    const { names: deps } = names(reverse, { 'osm:52.5000,13.4000': long, 'osm:52.6000,13.5000': '' })
    const { service, files } = setup({ config: { placeNames: true }, names: deps })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect(files.get(FILE)).toContain(long)
    expect(files.get('OwnTracks/Übersicht/2026-W11.md')).toContain(long)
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

describe('OwnTracksService: known places and rewrite', () => {
  const FILE = dayFilePath('OwnTracks', '2026-03-10')
  const MIN = 60

  async function feedDay(service: OwnTracksService) {
    for (const [dt, lat, lon] of [[0, 52.5, 13.4], [30, 52.5, 13.4], [35, 52.52, 13.42], [40, 52.54, 13.44], [60, 52.6, 13.5], [90, 52.6, 13.5]] as const) {
      await service.ingest(V, loc(T0 + dt * MIN, lat, lon), 'ph')
    }
  }

  function memoryPlaces(initial: Array<{ lat: number; lon: number; radius: number; name: string }> = []) {
    const list: Array<{ id: string; lat: number; lon: number; radius: number; name: string; confirmed: boolean }> = []
    const store: IKnownPlaceStore = {
      list: async () => [...list],
      add: async (_v, input) => {
        const place = { id: `p${list.length}`, ...input, confirmed: input.confirmed === true }
        list.push(place)
        return place
      },
      addMany: async (_v, inputs) => {
        for (const input of inputs) list.push({ id: `p${list.length}`, ...input, confirmed: input.confirmed === true })
      },
      update: async () => null,
      remove: async () => false,
    }
    for (const p of initial) list.push({ id: `p${list.length}`, ...p, confirmed: false })
    return { store, list }
  }

  it('uses a known place before asking the geocoder, even with names off', async () => {
    const reverse = vi.fn(async () => ({ name: 'Falscher Ort', address: '', country: 'de' }))
    const geocoder = { getGeocoder: async () => ({ kind: 'osm' as const, geocoder: { reverse, nearby: async () => [] } }), cache: { load: async () => ({}), merge: async () => undefined } }
    const { store } = memoryPlaces([{ lat: 52.5002, lon: 13.4002, radius: 100, name: 'Mein Ort' }])
    const { service, files } = setup({ config: { placeNames: true }, names: geocoder, places: store })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    await vi.waitFor(() => expect(files.get(FILE)).toContain('Falscher Ort'))
    expect(files.get(FILE)).toContain('Mein Ort')
    expect(reverse).toHaveBeenCalledTimes(1)
  })

  it('adds a looked-up spot to the known places', async () => {
    const reverse = vi.fn(async () => ({ name: 'Café Mitte', address: '', country: 'de' }))
    const cache = { load: async () => ({}), merge: vi.fn(async () => undefined) }
    const { store, list } = memoryPlaces()
    const { service, files } = setup({ config: { placeNames: true }, names: { getGeocoder: async () => ({ kind: 'osm' as const, geocoder: { reverse, nearby: async () => [] } }), cache }, places: store })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    await vi.waitFor(() => expect(files.get(FILE)).toContain('Café Mitte'))
    expect(list.map((p) => p.name)).toEqual(['Café Mitte', 'Café Mitte'])
    expect(list[0]).toMatchObject({ lat: 52.5, lon: 13.4, radius: 50, confirmed: false })
  })

  it('writes every day again and reports progress', async () => {
    const { service, files, writes } = setup({ dates: ['2026-03-10'] })
    await feedDay(service)
    files.clear()
    writes.length = 0
    expect(await service.startRewriteAll(V)).toEqual({ total: 1 })
    await vi.waitFor(async () => expect((await service.getStatus(V)).rewrite).toEqual({ running: false, done: 1, total: 1 }))
    expect(files.get(FILE)).toContain('<!--ot:start-->')
  })

  it('refuses a second rewrite while one runs', async () => {
    const { service } = setup({ dates: ['2026-03-10', '2026-03-11'] })
    await feedDay(service)
    await service.startRewriteAll(V)
    await expect(service.startRewriteAll(V)).rejects.toThrow('läuft schon')
  })

  it('closes the day before when the first point of a new day arrives', async () => {
    let now = (T0 + 3600) * 1000
    const { service, writes, files } = setup({ now: () => now })
    await service.ingest(V, loc(T0, 52.5, 13.4), 'ph')
    await service.ingest(V, loc(T0 + 1800, 52.5, 13.4), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/2026/03/2026-03-10.md')).not.toContain('–23:59 |')
    now = (T0 + 86_400 + 3600) * 1000
    writes.length = 0
    await service.ingest(V, loc(T0 + 86_400, 52.5, 13.4), 'ph')
    await service.flush()
    expect(files.get('OwnTracks/2026/03/2026-03-10.md')).toContain('–23:59 |')
    expect(writes).toContain('OwnTracks/2026/03/2026-03-10.md')
    expect(writes).toContain('OwnTracks/2026/03/2026-03-11.md')
  })
})

describe('OwnTracksService: spot list, lookup and changes', () => {
  const FILE = dayFilePath('OwnTracks', '2026-03-10')
  const MIN = 60

  async function feedDay(service: OwnTracksService) {
    for (const [dt, lat, lon] of [[0, 52.5, 13.4], [30, 52.5, 13.4], [35, 52.52, 13.42], [40, 52.54, 13.44], [60, 52.6, 13.5], [90, 52.6, 13.5]] as const) {
      await service.ingest(V, loc(T0 + dt * MIN, lat, lon), 'ph')
    }
  }

  function geocoderOf(nearby: IGeocoder['nearby']): ServiceNames {
    return {
      getGeocoder: async () => ({ kind: 'osm' as const, geocoder: { reverse: async () => null, nearby } }),
      cache: { load: async () => ({}), merge: async () => undefined },
    }
  }

  it('lists the spots of all days that no place covers', async () => {
    const places = new KnownPlaceStore(() => '/nonexistent', { info() {}, warn() {}, error() {}, debug() {} })
    const known: Array<{ id: string; lat: number; lon: number; radius: number; name: string; confirmed: boolean }> = [{ id: 'k1', lat: 52.6, lon: 13.5, radius: 100, name: 'Büro', confirmed: true }]
    const store = { ...places, list: async () => known, add: async () => null, addMany: async () => undefined, update: async () => null, remove: async () => false } as unknown as IKnownPlaceStore
    const { service } = setup({ places: store })
    await feedDay(service)
    const spots = await service.listSpots(V)
    expect(spots).toHaveLength(1)
    expect(spots[0]).toMatchObject({ visits: 1, name: null, lastDate: '2026-03-10' })
    expect(spots[0]?.lat).toBeCloseTo(52.5, 3)
  })

  it('offers the names of the name service near a spot', async () => {
    const nearby = vi.fn(async () => [{ name: 'Café Mitte', address: 'Hauptstr. 1, Berlin', country: 'de', point: { lat: 52.501, lon: 13.401 } }])
    const { service } = setup({ names: geocoderOf(nearby) })
    expect(await service.lookupPlaces(V, 52.5, 13.4, 'café')).toEqual([{ name: 'Café Mitte (Hauptstr. 1, Berlin)', lat: 52.501, lon: 13.401 }])
    expect(nearby).toHaveBeenCalledWith({ lat: 52.5, lon: 13.4 }, 'café')
  })

  it('says so when there is no name service', async () => {
    const { service } = setup()
    await expect(service.lookupPlaces(V, 52.5, 13.4)).rejects.toThrow('Namensdienst')
  })

  it('writes the days again that have a stay near a place that was changed', async () => {
    const list: Array<{ id: string; lat: number; lon: number; radius: number; name: string; confirmed: boolean }> = []
    const store: IKnownPlaceStore = {
      list: async () => [...list],
      add: async (_v, input) => { const p = { id: 'p0', ...input, confirmed: input.confirmed === true }; list.push(p); return p },
      addMany: async () => undefined,
      update: async (_v, id, input) => { const i = list.findIndex((p) => p.id === id); const p = { id, ...input, confirmed: input.confirmed === true }; list[i] = p; return p },
      remove: async () => false,
    }
    const { service, files } = setup({ places: store })
    await feedDay(service)
    await service.writeDay(V, '2026-03-10')
    expect(files.get(FILE)).not.toContain('Neuer Name')
    const place = await service.addPlace(V, { lat: 52.5, lon: 13.4, radius: 100, name: 'Neuer Name' })
    expect(place.confirmed).toBe(true)
    await vi.waitFor(async () => expect((await service.getStatus(V)).rewrite?.running).toBe(false))
    expect(files.get(FILE)).toContain('Neuer Name')
    await service.updatePlace(V, place.id, { lat: 52.5, lon: 13.4, radius: 100, name: 'Anderer Name' })
    await vi.waitFor(() => expect(files.get(FILE)).toContain('Anderer Name'))
    expect(files.get('OwnTracks/Übersicht/2026-W11.md')).toContain('Anderer Name')
  })
})

describe('KnownPlaceStore', () => {
  it('adds, covers, changes and removes places', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'otp-'))
    try {
      const store = new KnownPlaceStore(() => root, { info() {}, warn() {}, error() {}, debug() {} })
      const home = await store.add(V, { lat: 50.1, lon: 8.5, radius: 80, name: 'Zuhause', confirmed: true })
      expect(home).toMatchObject({ confirmed: true })
      expect((await store.add(V, { lat: 52, lon: 10, radius: 50, name: 'Gelernt' }))?.confirmed).toBe(false)
      await store.remove(V, (await store.list(V)).find((p) => p.name === 'Gelernt')?.id ?? '')
      await store.addMany(V, [{ lat: 50.1001, lon: 8.5001, radius: 50, name: 'Doppelt' }, { lat: 51, lon: 9, radius: 50, name: 'Büro' }])
      expect((await store.list(V)).map((p) => p.name)).toEqual(['Zuhause', 'Büro'])
      const changed = await store.update(V, home?.id ?? '', { lat: 50.1, lon: 8.5, radius: 120, name: 'Zuhause neu' })
      expect(changed).toMatchObject({ radius: 120, name: 'Zuhause neu' })
      expect(await store.update(V, 'nope', { lat: 1, lon: 1, radius: 50, name: 'x' })).toBeNull()
      expect(await store.remove(V, home?.id ?? '')).toBe(true)
      expect(await store.remove(V, home?.id ?? '')).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('feature switched off', () => {
  it('holds a day back while off and writes it once the feature is on again', async () => {
    vi.useFakeTimers()
    try {
      let on = false
      const { service, writes } = setup({ active: () => on, debounceMs: 50 })
      await service.ingest(V, loc(T0 + 10), 'ph')
      await vi.advanceTimersByTimeAsync(200)
      expect(writes).toHaveLength(0)
      on = true
      await vi.advanceTimersByTimeAsync(100)
      expect(writes.some((w) => w.endsWith('.md'))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('OwnTracksService: flush, error cap and foreign pins', () => {
  it('does not write on shutdown while the feature is off', async () => {
    const { service, writes } = setup({ active: () => false })
    await service.ingest(V, loc(T0 + 10), 'ph')
    await service.flush()
    expect(writes).toHaveLength(0)
  })

  it('shows at most the three newest failing days', async () => {
    const files: Record<string, string> = {}
    for (const d of ['05', '06', '07', '08', '09']) files[`OwnTracks/2026/03/2026-03-${d}.md`] = '# Meine Notiz\n'
    const { service } = setup({ files })
    for (const d of ['05', '06', '07', '08', '09']) {
      await service.ingest(V, loc(Date.UTC(2026, 2, Number(d), 12) / 1000), 'ph')
      await service.writeDay(V, `2026-03-${d}`)
    }
    const error = (await service.getStatus(V)).lastError ?? ''
    expect(error.match(/eigene Notiz/g)).toHaveLength(3)
    expect(error).toContain('2026-03-09.md')
    expect(error).not.toContain('2026-03-05.md')
  })

  it('warns when a file that is not one of our pins is replaced', async () => {
    const onWarn = vi.fn()
    const { service, files } = setup({ files: { 'OwnTracks/pins/pin-1.svg': '<svg>mine</svg>' }, onWarn })
    await service.ingest(V, loc(T0), 'ph')
    await service.writeDay(V, '2026-03-10')
    expect(onWarn).toHaveBeenCalledWith(V, expect.stringContaining('pin-1.svg'))
    expect(files.get('OwnTracks/pins/pin-1.svg')).toContain('#2563eb')
  })
})

describe('OwnTracksService: status errors and foreign files', () => {
  it('keeps the failure of one day when another day is written fine', async () => {
    const { service } = setup({ files: { 'OwnTracks/2026/03/2026-03-09.md': '# Meine Notiz\n' } })
    await service.ingest(V, loc(T0 - 86_400), 'ph')
    await service.ingest(V, loc(T0), 'ph')
    await service.writeDay(V, '2026-03-09')
    await service.writeDay(V, '2026-03-10')
    expect((await service.getStatus(V)).lastError).toContain('eigene Notiz')
  })

  it('does not write the route file next to a day file that is somebody else\'s note', async () => {
    const { service, files } = setup({ files: { 'OwnTracks/2026/03/2026-03-10.md': '# Meine Notiz\n' } })
    await service.ingest(V, loc(T0), 'ph')
    await service.ingest(V, loc(T0 + 3600, 52.6, 13.5), 'ph')
    await service.ingest(V, loc(T0 + 7200, 52.7, 13.6), 'ph')
    await service.writeDay(V, '2026-03-10')
    expect(files.get('OwnTracks/2026/03/2026-03-10.md')).toBe('# Meine Notiz\n')
    expect(files.has('OwnTracks/2026/03/2026-03-10.geojson')).toBe(false)
  })
})
