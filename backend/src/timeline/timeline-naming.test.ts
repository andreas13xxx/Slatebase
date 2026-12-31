import { describe, it, expect, beforeEach } from 'vitest'
import { TimelineService, dayPath } from './timeline-service.js'
import type { TimelineNamingDeps } from './timeline-service.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { IPlaceCache, ITimelineConfigStore, ITimelineSecrets, ITimelineVaultAccess, NamingStatus, TimelineConfig } from './types.js'
import { GeocoderAuthError, GeocoderQuotaError, GeocoderTransientError } from './geocoder.js'
import type { IGeocoder, PlaceName } from './geocoder.js'
import { TimelineConfigError } from './errors.js'

const VAULT = 'abcdef012345'
const ACTOR = { userId: 'u1', username: 'andreas' }

function configStore(initial: Partial<TimelineConfig> = {}): ITimelineConfigStore {
  let current: TimelineConfig = { ...DEFAULT_TIMELINE_CONFIG, vaultId: VAULT, ...initial }
  return { listOwnerIds: async () => [], clearVault: async () => 0, removeOwner: async () => {}, importIfAbsent: async () => false, get: async () => current, patch: async (_v, p) => { current = { ...current, ...p }; return current } }
}

function memoryVault() {
  const files = new Map<string, string>()
  const access: ITimelineVaultAccess = {
    readText: async (_v, p) => files.get(p) ?? null,
    writeText: async (_v, p, c) => { files.set(p, c) },
    listFiles: async (_v, folder) => [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).sort(),
  }
  return { files, access }
}

function memoryCache(): IPlaceCache & { data: Record<string, string> } {
  const data: Record<string, string> = {}
  return { data, load: async () => ({ ...data }), merge: async (_v, add) => { Object.assign(data, add) } }
}

function memorySecrets(key: string | null = null): ITimelineSecrets & { key: string | null } {
  const s = {
    key,
    getGoogleKey: async () => s.key,
    setGoogleKey: async (_v: string, k: string) => { s.key = k },
    deleteGoogleKey: async () => { s.key = null },
  }
  return s
}

/** One home stay, two other places (one twice), one trip. */
function exportRows(): unknown[] {
  const t = (h: number, m: number) => `2026-09-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000+02:00`
  const visit = (a: number, b: number, id: string, lat: string, sem = 'Unknown') => ({
    startTime: t(a, 0), endTime: t(b, 0),
    visit: { topCandidate: { semanticType: sem, placeID: id, placeLocation: `geo:${lat},8.5` } },
  })
  return [
    visit(7, 8, 'h', '50.1000', 'Home'),
    visit(9, 10, 'a', '50.2000'),
    visit(11, 12, 'b', '50.3000'),
    visit(13, 14, 'a2', '50.2000'),
  ]
}

async function waitFor(service: TimelineService, state: NamingStatus['state'] = 'done'): Promise<NamingStatus> {
  for (let i = 0; i < 200; i++) {
    const s = service.getNamingStatus(VAULT)
    if (s.state === state || (state === 'done' && s.state === 'error')) return s
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('naming did not finish')
}

describe('naming places', () => {
  let vault: ReturnType<typeof memoryVault>
  let cache: ReturnType<typeof memoryCache>
  let secrets: ReturnType<typeof memorySecrets>
  let asked: Array<{ lat: number; lon: number }>
  let reverse: (p: { lat: number; lon: number }) => Promise<PlaceName | null>
  let applied: number[]
  let errors: unknown[]

  function build(cfg: Partial<TimelineConfig> = { geocoder: 'osm' }): TimelineService {
    const geocoder: IGeocoder = {
      reverse: async (p) => { asked.push(p); return reverse(p) },
      nearby: async () => [],
    }
    const deps: TimelineNamingDeps = {
      cache, secrets, createGeocoder: () => geocoder, sleep: async () => {}, onError: (_v, e) => { errors.push(e) },
    }
    return new TimelineService(configStore(cfg), vault.access, { namesApplied: (_v, _f, n) => { applied.push(n) } }, deps)
  }

  beforeEach(() => {
    vault = memoryVault()
    cache = memoryCache()
    secrets = memorySecrets()
    asked = []
    applied = []
    errors = []
    reverse = async (p) => ({ name: `Ort ${p.lat}`, address: 'Weg 1, Stadt', country: 'de' })
  })

  it('two triggers at the same moment start only one run', async () => {
    const service = build({ geocoder: 'none' })
    await service.importExport(VAULT, exportRows(), ACTOR)
    await service.setConfig(VAULT, { geocoder: 'osm' })
    const [a, b] = await Promise.all([service.startNaming(VAULT), service.startNaming(VAULT)])
    expect(a.state).toBe('running')
    expect(b.state).toBe('running')
    await waitFor(service)
    expect(asked).toHaveLength(2)
  })

  it('names each place once, never home, and writes the names after the import', async () => {
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    const status = await waitFor(service)
    expect(status).toMatchObject({ state: 'done', total: 2, done: 2, failed: 0, filesChanged: 1 })
    expect(asked.map((p) => p.lat).sort()).toEqual([50.2, 50.3])
    const md = vault.files.get(dayPath('Timeline', '2026-09-01')) ?? ''
    expect(md).toContain('Ort 50.2 (Weg 1, Stadt)')
    expect(md).toContain('🏠 Zuhause')
    expect(md).not.toContain('Ort 50.1 ')
    expect(md).not.toContain('✎')
    expect(vault.files.get('Timeline/Übersicht.md')).toContain('Ort 50.3')
    expect(applied).toEqual([1])
    expect(Object.keys(cache.data).sort()).toEqual(['osm:50.2000,8.5000', 'osm:50.3000,8.5000'])
  })

  it('one day file that cannot be written does not keep the names from the other days', async () => {
    const service = build()
    const rows = exportRows()
    const other = (rows as Array<Record<string, unknown>>).map((r) => ({ ...r, startTime: String(r['startTime']).replace('09-01', '09-02'), endTime: String(r['endTime']).replace('09-01', '09-02') }))
    await service.importExport(VAULT, [...rows, ...other], ACTOR)
    await waitFor(service)
    // names are cached now; wipe the names from both files, then fail one write
    const bad = dayPath('Timeline', '2026-09-01')
    const good = dayPath('Timeline', '2026-09-02')
    for (const f of [bad, good]) vault.files.set(f, (vault.files.get(f) ?? '').replace(/📍 Ort [^|]*\|/g, '📍 Ort |'))
    const write = vault.access.writeText
    vault.access.writeText = async (v, p, c) => { if (p === bad) throw new Error('EPERM'); return write(v, p, c) }
    await service.startNaming(VAULT)
    const status = await waitFor(service)
    expect(status.filesChanged).toBe(1)
    expect(status.error).toContain('EPERM')
    expect(vault.files.get(good)).toContain('Ort 50.2')
  })

  it('tells when the overview could not be rebuilt after a naming run', async () => {
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    await waitFor(service)
    vault.files.set('Timeline/Übersicht.md', 'Meine eigene Notiz')
    const day = dayPath('Timeline', '2026-09-01')
    vault.files.set(day, (vault.files.get(day) ?? '').replace(/📍 Ort [^|]*\|/g, '📍 Ort |'))
    await service.startNaming(VAULT)
    const status = await waitFor(service)
    expect(status.filesChanged).toBe(1)
    expect(status.error).toContain('eigene Notiz')
    expect(vault.files.get('Timeline/Übersicht.md')).toBe('Meine eigene Notiz')
  })

  it('gives up after five failed lookups in a row', async () => {
    const service = build()
    reverse = async () => { throw new GeocoderTransientError('down') }
    const rows = Array.from({ length: 8 }, (_v, i) => ({
      startTime: `2026-09-01T${String(8 + i).padStart(2, '0')}:00:00.000+02:00`, endTime: `2026-09-01T${String(8 + i).padStart(2, '0')}:30:00.000+02:00`,
      visit: { topCandidate: { semanticType: 'Unknown', placeID: `p${i}`, placeLocation: `geo:50.${i}000,8.5` } },
    }))
    await service.importExport(VAULT, rows, ACTOR)
    const status = await waitFor(service)
    expect(asked).toHaveLength(5)
    expect(status.state).toBe('error')
    expect(status.error).toContain('nicht erreichbar')
  })

  it('asks nothing when naming is off', async () => {
    const service = build({ geocoder: 'none' })
    await service.importExport(VAULT, exportRows(), ACTOR)
    expect(asked).toEqual([])
    expect(service.getNamingStatus(VAULT).state).toBe('idle')
    await expect(service.startNaming(VAULT)).rejects.toThrow(TimelineConfigError)
  })

  it('does not ask again for a cached place', async () => {
    cache.data['osm:50.2000,8.5000'] = 'Bekannt'
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    await waitFor(service)
    expect(asked.map((p) => p.lat)).toEqual([50.3])
    expect(vault.files.get(dayPath('Timeline', '2026-09-01'))).toContain('Bekannt')
  })

  it('keeps names that came from the other service apart', async () => {
    cache.data['google:50.2000,8.5000'] = 'Von Google'
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    await waitFor(service)
    expect(asked).toHaveLength(2)
  })

  it('remembers a place the service knows nothing about, and leaves it unnamed', async () => {
    reverse = async () => null
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    const status = await waitFor(service)
    expect(status.filesChanged).toBe(0)
    expect(cache.data['osm:50.2000,8.5000']).toBe('')
    expect(vault.files.get(dayPath('Timeline', '2026-09-01'))).toContain('📍 Ort |')
    expect(applied).toEqual([])
  })

  it('skips a place whose request failed and does not cache it', async () => {
    reverse = async (p) => { if (p.lat === 50.2) throw new GeocoderTransientError('offline'); return { name: 'Gut', address: '', country: 'de' } }
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    const status = await waitFor(service)
    expect(status).toMatchObject({ state: 'done', failed: 1, done: 1, filesChanged: 1 })
    expect(cache.data['osm:50.2000,8.5000']).toBeUndefined()
  })

  it('stops at a refused key or a limit, keeps what it has and says why', async () => {
    let n = 0
    reverse = async () => { if (++n === 2) throw new GeocoderQuotaError('Limit erreicht'); return { name: 'Erster', address: '', country: 'de' } }
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    const status = await waitFor(service)
    expect(status).toMatchObject({ state: 'error', error: 'Limit erreicht', done: 1, filesChanged: 1 })
    expect(asked).toHaveLength(2)
  })

  it('does not start a second run while one is going', async () => {
    let release: () => void = () => {}
    reverse = () => new Promise((resolve) => { release = () => resolve(null) })
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    await new Promise((r) => setTimeout(r, 20))
    const again = await service.startNaming(VAULT)
    expect(again.state).toBe('running')
    release()
    for (let i = 0; i < 5; i++) { await new Promise((r) => setTimeout(r, 10)); release() }
    await waitFor(service)
  })

  it('does not rename a row a person changed in the meantime', async () => {
    const service = build({ geocoder: 'none' })
    await service.importExport(VAULT, exportRows(), ACTOR)
    const file = dayPath('Timeline', '2026-09-01')
    vault.files.set(file, (vault.files.get(file) ?? '').replace(/📍 Ort/, '📍 Bei Oma ✎'))
    await service.setConfig(VAULT, { geocoder: 'osm' })
    await service.startNaming(VAULT)
    await waitFor(service)
    expect(vault.files.get(file)).toContain('Bei Oma ✎')
  })

  it('reports an unexpected failure without details', async () => {
    reverse = async () => { throw new Error('/etc/secret path') }
    const service = build()
    await service.importExport(VAULT, exportRows(), ACTOR)
    const status = await waitFor(service, 'error')
    expect(status.state).toBe('error')
    expect(JSON.stringify(status)).not.toContain('secret')
    expect(errors).toHaveLength(1)
  })
})

describe('Google key', () => {
  it('checks a key before it stores it, and never returns it', async () => {
    const secrets = memorySecrets()
    let tested: string | null = null
    const deps: TimelineNamingDeps = {
      cache: memoryCache(), secrets,
      createGeocoder: (_k, key) => ({ reverse: async () => { tested = key; return null }, nearby: async () => [] }),
    }
    const service = new TimelineService(configStore(), memoryVault().access, {}, deps)
    await service.setGoogleKey(VAULT, '  KEY123 ')
    expect(tested).toBe('KEY123')
    expect(secrets.key).toBe('KEY123')
    const cfg = await service.getConfig(VAULT)
    expect(cfg.googleKeySet).toBe(true)
    expect(JSON.stringify(cfg)).not.toContain('KEY123')
  })

  it('refuses a key Google rejects, with the reason, and stores nothing', async () => {
    const secrets = memorySecrets()
    const deps: TimelineNamingDeps = {
      cache: memoryCache(), secrets,
      createGeocoder: () => ({ reverse: async () => { throw new GeocoderAuthError('Google lehnt die Anfrage ab (403)') }, nearby: async () => [] }),
    }
    const service = new TimelineService(configStore(), memoryVault().access, {}, deps)
    await expect(service.setGoogleKey(VAULT, 'BAD')).rejects.toThrow(/funktioniert nicht.*403/)
    expect(secrets.key).toBeNull()
  })

  it('refuses an unusable key', async () => {
    const deps: TimelineNamingDeps = { cache: memoryCache(), secrets: memorySecrets(), createGeocoder: () => null }
    const service = new TimelineService(configStore(), memoryVault().access, {}, deps)
    for (const key of ['', '   ', 'a b', 'x'.repeat(400)]) {
      await expect(service.setGoogleKey(VAULT, key)).rejects.toThrow(TimelineConfigError)
    }
  })

  it('does not let Google be chosen without a key, and switches naming off when the key goes', async () => {
    const secrets = memorySecrets('K')
    const deps: TimelineNamingDeps = { cache: memoryCache(), secrets, createGeocoder: () => null }
    const service = new TimelineService(configStore(), memoryVault().access, {}, deps)
    expect((await service.setConfig(VAULT, { geocoder: 'google' })).geocoder).toBe('google')
    await service.removeGoogleKey(VAULT)
    expect(await service.getConfig(VAULT)).toMatchObject({ geocoder: 'none', googleKeySet: false })
    await expect(service.setConfig(VAULT, { geocoder: 'google' })).rejects.toThrow(/Schlüssel/)
  })

  it('refuses any service when the server has no naming set up', async () => {
    const service = new TimelineService(configStore(), memoryVault().access)
    await expect(service.setConfig(VAULT, { geocoder: 'osm' })).rejects.toThrow(/nicht eingerichtet/)
    await expect(service.setGoogleKey(VAULT, 'K')).rejects.toThrow(/nicht eingerichtet/)
  })
})
