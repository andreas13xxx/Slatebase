import { describe, it, expect, beforeEach } from 'vitest'
import { TimelineEditor, TimelineConflictError, TimelineNotFoundError, NO_FILE_ETAG } from './timeline-edit.js'
import type { TimelineDayView } from './timeline-edit.js'
import { TimelineService, dayPath } from './timeline-service.js'
import { TimelineConfigError } from './errors.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { ITimelineConfigStore, ITimelineVaultAccess, TimelineConfig } from './types.js'
import type { IGeocoder } from './geocoder.js'

const VAULT = 'abcdef012345'
const ACTOR = { userId: 'u1', username: 'andreas' }
const DATE = '2026-09-01'

function configStore(initial: Partial<TimelineConfig> = {}): ITimelineConfigStore {
  let current: TimelineConfig = { ...DEFAULT_TIMELINE_CONFIG, vaultId: VAULT, ...initial }
  return { listOwnerIds: async () => [], clearVault: async () => 0, removeOwner: async () => {}, importIfAbsent: async () => false, get: async () => current, patch: async (_v, p) => { current = { ...current, ...p }; return current } }
}

function exportRows(): unknown[] {
  const t = (h: number, m: number) => `${DATE}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000+02:00`
  return [
    { startTime: t(8, 0), endTime: t(8, 30), activity: { start: 'geo:50.1,8.5', end: 'geo:50.2,8.6', distanceMeters: '5000', topCandidate: { type: 'in passenger vehicle' } } },
    { startTime: t(8, 30), endTime: t(10, 0), visit: { topCandidate: { semanticType: 'Unknown', placeID: 'p', placeLocation: 'geo:50.2,8.6' } } },
  ]
}

describe('TimelineEditor', () => {
  let files: Map<string, string>
  let writes: string[]
  let edited: string[]
  let geocoder: IGeocoder | null
  let editor: TimelineEditor
  let service: TimelineService
  let view: TimelineDayView

  beforeEach(async () => {
    files = new Map()
    writes = []
    edited = []
    geocoder = null
    const vault: ITimelineVaultAccess = {
      readText: async (_v, p) => files.get(p) ?? null,
      writeText: async (_v, p, c) => { files.set(p, c); writes.push(p) },
      listFiles: async (_v, folder) => [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).sort(),
    }
    const config = configStore()
    service = new TimelineService(config, vault)
    editor = new TimelineEditor({
      target: (o) => service.target(o),
      vault,
      withLock: (v, fn) => service.withLock(v, fn),
      rebuildOverview: (v, folder) => service.rebuildOverview(v, folder),
      getGeocoder: async () => geocoder,
      hooks: { dayEdited: (_v, p) => { edited.push(p) } },
    })
    await service.importExport(VAULT, exportRows(), ACTOR)
    writes.length = 0
    view = await editor.getDay(VAULT, DATE)
  })

  const visitKey = () => view.entries.find((e) => e.kind === 'visit')?.key ?? ''
  const tripKey = () => view.entries.find((e) => e.kind === 'trip')?.key ?? ''

  it('reads a day as entries with local times', () => {
    expect(view).toMatchObject({ date: DATE, exists: true })
    expect(view.entries.map((e) => [e.kind, e.startTime, e.endTime])).toEqual([['trip', '08:00', '08:30'], ['visit', '08:30', '10:00']])
    expect(view.entries[0]).toMatchObject({ mode: 'car', distanceM: 5000, edited: false })
    expect(view.entries[1]).toMatchObject({ name: '', point: { lat: 50.2, lon: 8.6 }, semantic: 'other' })
  })

  it('answers an empty day that has no file', async () => {
    expect(await editor.getDay(VAULT, '2026-01-01')).toEqual({ date: '2026-01-01', exists: false, etag: NO_FILE_ETAG, entries: [] })
  })

  it('lists the days', async () => {
    expect(await editor.listDays(VAULT)).toEqual([DATE])
  })

  it('changes the place of a stay, marks it, and rebuilds the overview', async () => {
    const next = await editor.patch(VAULT, DATE, visitKey(), { name: 'Bei Oma', point: { lat: 48.1, lon: 11.5 } }, view.etag, ACTOR)
    expect(next.entries.find((e) => e.kind === 'visit')).toMatchObject({ name: 'Bei Oma', point: { lat: 48.1, lon: 11.5 }, edited: true })
    expect(next.etag).not.toBe(view.etag)
    expect(files.get(dayPath('Timeline', DATE))).toContain('📍 Bei Oma ✎')
    expect(files.get('Timeline/Übersicht.md')).toContain('Bei Oma')
    expect(edited).toEqual([dayPath('Timeline', DATE)])
  })

  it('changes the means of transport', async () => {
    const next = await editor.patch(VAULT, DATE, tripKey(), { mode: 'train' }, view.etag, ACTOR)
    expect(next.entries.find((e) => e.kind === 'trip')).toMatchObject({ mode: 'train', edited: true })
    expect(files.get(dayPath('Timeline', DATE))).toContain('🚆 Zug ✎')
  })

  it('refuses a change that does not fit the entry and writes nothing', async () => {
    await expect(editor.patch(VAULT, DATE, tripKey(), { name: 'x' }, view.etag, ACTOR)).rejects.toThrow(TimelineConfigError)
    await expect(editor.patch(VAULT, DATE, visitKey(), { mode: 'car' }, view.etag, ACTOR)).rejects.toThrow(TimelineConfigError)
    expect(writes).toEqual([])
  })

  it('refuses an entry that is gone', async () => {
    await expect(editor.patch(VAULT, DATE, 'v,2026-09-01T03:00', { name: 'x' }, view.etag, ACTOR)).rejects.toThrow(TimelineNotFoundError)
    await expect(editor.remove(VAULT, DATE, 't,2026-09-01T03:00', view.etag, ACTOR)).rejects.toThrow(TimelineNotFoundError)
  })

  it('refuses a change made on an old version, whoever changed the file', async () => {
    await editor.patch(VAULT, DATE, tripKey(), { mode: 'bus' }, view.etag, ACTOR)
    await expect(editor.patch(VAULT, DATE, visitKey(), { name: 'x' }, view.etag, ACTOR)).rejects.toThrow(TimelineConflictError)
    const file = dayPath('Timeline', DATE)
    const fresh = await editor.getDay(VAULT, DATE)
    files.set(file, `${files.get(file)}\nEigene Notiz\n`)
    await expect(editor.remove(VAULT, DATE, tripKey(), fresh.etag, ACTOR)).rejects.toThrow(TimelineConflictError)
  })

  it('deletes an entry, leaves a tombstone, and an import does not bring it back', async () => {
    const next = await editor.remove(VAULT, DATE, tripKey(), view.etag, ACTOR)
    expect(next.entries.map((e) => e.kind)).toEqual(['visit'])
    expect(files.get(dayPath('Timeline', DATE))).toContain('<!--tl:deleted t,2026-09-01T08:00-->')
    const again = await service.importExport(VAULT, exportRows(), ACTOR)
    expect(again.entriesAdded).toBe(0)
    expect((await editor.getDay(VAULT, DATE)).entries).toHaveLength(1)
  })

  it('deleting the last trip drops the route link and empties the route file', async () => {
    const vault: ITimelineVaultAccess = {
      readText: async (_v, p) => files.get(p) ?? null,
      writeText: async (_v, p, c) => { files.set(p, c) },
      listFiles: async (_v, folder) => [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).sort(),
    }
    files.clear()
    const config = configStore({ routes: true })
    const svc = new TimelineService(config, vault)
    const ed = new TimelineEditor({
      target: (o) => svc.target(o), vault, withLock: (v, fn) => svc.withLock(v, fn),
      rebuildOverview: (v, folder) => svc.rebuildOverview(v, folder), getGeocoder: async () => null, hooks: {},
    })
    await svc.importExport(VAULT, exportRows(), ACTOR)
    const file = dayPath('Timeline', DATE)
    const routes = file.replace(/\.md$/, '.geojson')
    expect(files.get(file)).toContain('geojson: [[')
    const day = await ed.getDay(VAULT, DATE)
    const trip = day.entries.find((e) => e.kind === 'trip')?.key ?? ''
    await ed.remove(VAULT, DATE, trip, day.etag, ACTOR)
    expect(files.get(file)).not.toContain('geojson:')
    expect(JSON.parse(files.get(routes) ?? '{}')).toEqual({ type: 'FeatureCollection', features: [] })
  })

  it('adds an entry by hand, sorted in, and a deleted one can be added back', async () => {
    const added = await editor.add(VAULT, DATE, { kind: 'visit', startTime: '07:00', endTime: '07:45', name: 'Bäcker', point: { lat: 50, lon: 8 } }, view.etag, ACTOR)
    expect(added.entries.map((e) => e.startTime)).toEqual(['07:00', '08:00', '08:30'])
    expect(added.entries[0]).toMatchObject({ name: 'Bäcker', edited: true })

    const gone = await editor.remove(VAULT, DATE, tripKey(), added.etag, ACTOR)
    const back = await editor.add(VAULT, DATE, { kind: 'trip', startTime: '08:00', endTime: '08:30', mode: 'bike', from: { lat: 1, lon: 2 }, to: { lat: 3, lon: 4 } }, gone.etag, ACTOR)
    expect(back.entries.find((e) => e.kind === 'trip')).toMatchObject({ mode: 'bike' })
    expect(files.get(dayPath('Timeline', DATE))).not.toContain('deleted t,2026-09-01T08:00')
  })

  it('deleting a stay writes the extended tombstone; adding it back by hand removes that line', async () => {
    const visit = view.entries.find((e) => e.kind === 'visit')
    expect(visit).toBeDefined()
    const gone = await editor.remove(VAULT, DATE, (visit as { key: string }).key, view.etag, ACTOR)
    const file = () => files.get(dayPath('Timeline', DATE)) ?? ''
    expect(file()).toMatch(/<!--tl:deleted v,2026-09-01T08:30,\d+,\d+,50\.2000,8\.6000-->/)
    expect((await service.importExport(VAULT, exportRows(), ACTOR)).entriesAdded).toBe(0)
    const back = await editor.add(VAULT, DATE, { kind: 'visit', startTime: '08:30', endTime: '10:00', name: 'Zurück', point: { lat: 50.2, lon: 8.6 } }, gone.etag, ACTOR)
    expect(back.entries.filter((e) => e.kind === 'visit')).toHaveLength(1)
    expect(file()).not.toContain('tl:deleted v,')
  })

  it('refuses an entry that clashes or is not usable, with the reason', async () => {
    await expect(editor.add(VAULT, DATE, { kind: 'visit', startTime: '08:30', endTime: '09:00', point: { lat: 1, lon: 2 } }, view.etag, ACTOR)).rejects.toThrow(/schon einen Eintrag/)
    await expect(editor.add(VAULT, DATE, { kind: 'visit', startTime: '10:00', endTime: '09:00', point: { lat: 1, lon: 2 } }, view.etag, ACTOR)).rejects.toThrow(/Ende/)
    await expect(editor.add(VAULT, DATE, { kind: 'trip', startTime: '11:00', endTime: '12:00' }, view.etag, ACTOR)).rejects.toThrow(/Start und Ziel/)
  })

  it('creates a day that has no file when the first entry is added', async () => {
    const day = '2026-02-02'
    const added = await editor.add(VAULT, day, { kind: 'visit', startTime: '09:00', endTime: '10:00', point: { lat: 1, lon: 2 } }, NO_FILE_ETAG, ACTOR)
    expect(added).toMatchObject({ date: day, exists: true })
    expect(files.has(dayPath('Timeline', day))).toBe(true)
    await expect(editor.add(VAULT, day, { kind: 'visit', startTime: '11:00', endTime: '12:00', point: { lat: 1, lon: 2 } }, NO_FILE_ETAG, ACTOR)).rejects.toThrow(TimelineConflictError)
  })

  it('does not touch a file it cannot read', async () => {
    const file = dayPath('Timeline', DATE)
    files.set(file, '# keine Timeline')
    const etag = (await editor.getDay(VAULT, DATE).catch(() => null)) ?? null
    expect(etag).toBeNull()
    writes.length = 0
    await expect(editor.add(VAULT, DATE, { kind: 'visit', startTime: '11:00', endTime: '12:00', point: { lat: 1, lon: 2 } }, 'whatever', ACTOR)).rejects.toThrow()
    expect(files.get(file)).toBe('# keine Timeline')
    expect(writes).toEqual([])
  })

  describe('nearby', () => {
    it('needs a service', async () => {
      await expect(editor.nearby(VAULT, { lat: 1, lon: 2 })).rejects.toThrow(/Ortsnamen-Dienst/)
    })

    it('gives labelled choices and drops answers without a point', async () => {
      geocoder = {
        reverse: async () => null,
        nearby: async () => [
          { name: 'Café Luise', address: 'Hauptstr. 1, Frankfurt', country: 'de', point: { lat: 50.1, lon: 8.6 } },
          { name: 'ohne Punkt', address: '', country: 'de' },
        ],
      }
      expect(await editor.nearby(VAULT, { lat: 50, lon: 8 }, 'Café')).toEqual([
        { label: 'Café Luise (Hauptstr. 1, Frankfurt)', name: 'Café Luise (Hauptstr. 1, Frankfurt)', point: { lat: 50.1, lon: 8.6 } },
      ])
    })
  })
})
