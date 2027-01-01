import { describe, it, expect, beforeEach } from 'vitest'
import { TimelineFormatError } from '@slatebase/shared-contracts'
import { OVERVIEW_FILE_NAME, TimelineService, dayPath } from './timeline-service.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { ITimelineConfigStore, ITimelineVaultAccess, TimelineConfig, TimelineImportResult } from './types.js'
import { TimelineConfigError, TimelineTooManyDaysError, TimelineVaultNotFoundError } from './errors.js'

const VAULT = 'abcdef012345'
const ACTOR = { userId: 'u1', username: 'andreas' }

function createMockConfigStore(initial: Partial<TimelineConfig> = {}): ITimelineConfigStore {
  let current: TimelineConfig = { ...DEFAULT_TIMELINE_CONFIG, vaultId: VAULT, ...initial }
  return {
    listOwnerIds: async () => [], clearVault: async () => 0, removeOwner: async () => {}, importIfAbsent: async () => false,
    get: async () => current,
    patch: async (_v, patch) => { current = { ...current, ...patch }; return current },
  }
}

interface MockVault extends ITimelineVaultAccess {
  files: Map<string, string>
  writes: string[]
}

function createMockVault(): MockVault {
  const files = new Map<string, string>()
  const writes: string[] = []
  return {
    files,
    writes,
    readText: async (_v, p) => files.get(p) ?? null,
    writeText: async (_v, p, content) => { files.set(p, content); writes.push(p) },
    listFiles: async (_v, folder) => [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).sort(),
  }
}

function exportRows(day = '2026-09-01', hour = 18): unknown[] {
  const t = (h: number, m: number) => `${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000+02:00`
  return [
    {
      startTime: t(hour, 0), endTime: t(hour, 20),
      activity: { start: 'geo:50.1,8.5', end: 'geo:50.2,8.6', distanceMeters: '12345', topCandidate: { type: 'in passenger vehicle' } },
    },
    {
      startTime: t(hour, 20), endTime: t(hour + 1, 30),
      visit: { topCandidate: { semanticType: 'Unknown', placeID: 'p', placeLocation: 'geo:50.2,8.6' } },
    },
  ]
}

describe('TimelineService', () => {
  let vault: MockVault
  let imported: Array<{ folder: string; result: TimelineImportResult }>
  let written: string[]
  let service: TimelineService

  beforeEach(() => {
    vault = createMockVault()
    imported = []
    written = []
    service = new TimelineService(createMockConfigStore(), vault, {
      fileWritten: (_v, p) => { written.push(p) },
      imported: (_v, result, folder) => { imported.push({ folder, result }) },
    })
  })

  it('writes one file per day and an overview', async () => {
    const rows = [...exportRows('2026-09-01'), ...exportRows('2026-09-02')]
    const r = await service.importExport(VAULT, rows, ACTOR)
    expect(r).toMatchObject({ daysCreated: 2, daysUpdated: 0, daysUnchanged: 0, entriesAdded: 4, rowsInvalidTotal: 0 })
    expect(vault.files.has('Timeline/2026/09/2026-09-01.md')).toBe(true)
    expect(vault.files.has('Timeline/2026/09/2026-09-02.md')).toBe(true)
    const overview = vault.files.get(`Timeline/${OVERVIEW_FILE_NAME}`)
    expect(overview).toContain('Tage mit Daten: **2**')
    expect(overview).toContain('[[Timeline/2026/09/2026-09-01|')
    expect(written).toContain(`Timeline/${OVERVIEW_FILE_NAME}`)
    expect(imported).toHaveLength(1)
  })

  it('a second import of the same export changes nothing', async () => {
    const rows = exportRows()
    await service.importExport(VAULT, rows, ACTOR)
    const before = new Map(vault.files)
    vault.writes.length = 0
    const r = await service.importExport(VAULT, rows, ACTOR)
    expect(r).toMatchObject({ daysCreated: 0, daysUpdated: 0, daysUnchanged: 1, entriesAdded: 0, entriesSkipped: 2 })
    expect(vault.writes).toEqual([])
    expect(vault.files).toEqual(before)
    expect(imported).toHaveLength(1)
  })

  it('adds only the new entries to an existing day', async () => {
    await service.importExport(VAULT, exportRows('2026-09-01', 8), ACTOR)
    const r = await service.importExport(VAULT, [...exportRows('2026-09-01', 8), ...exportRows('2026-09-01', 14)], ACTOR)
    expect(r).toMatchObject({ daysUpdated: 1, entriesAdded: 2, entriesSkipped: 2 })
    const md = vault.files.get(dayPath('Timeline', '2026-09-01')) ?? ''
    expect(md).toContain('places: 2')
    expect(md.match(/<!--tl:/g)).toHaveLength(4)
  })

  it('does not touch what a person changed', async () => {
    await service.importExport(VAULT, exportRows(), ACTOR)
    const file = dayPath('Timeline', '2026-09-01')
    vault.files.set(file, (vault.files.get(file) ?? '').replace('📍 Ort', '📍 Bei Oma ✎'))
    await service.importExport(VAULT, exportRows(), ACTOR)
    expect(vault.files.get(file)).toContain('📍 Bei Oma ✎')
  })

  it('leaves a day file it cannot read alone and says why', async () => {
    const file = dayPath('Timeline', '2026-09-01')
    vault.files.set(file, '# Mein eigener Text, keine Timeline')
    const r = await service.importExport(VAULT, [...exportRows('2026-09-01'), ...exportRows('2026-09-02')], ACTOR)
    expect(vault.files.get(file)).toBe('# Mein eigener Text, keine Timeline')
    expect(r.daysSkipped).toEqual([{ date: '2026-09-01', reason: expect.stringContaining('Frontmatter') }])
    expect(r.daysCreated).toBe(1)
  })

  it('does not treat a read failure as a missing file: the day is skipped with the reason', async () => {
    vault.readText = async () => { throw new Error('EBUSY') }
    const r = await service.importExport(VAULT, exportRows(), ACTOR)
    expect(r.daysSkipped).toEqual([{ date: '2026-09-01', reason: 'Die Datei lässt sich nicht lesen: EBUSY' }])
    expect(r.daysCreated).toBe(0)
    expect(vault.writes).toEqual([])
  })

  it('a locked day file does not fail the import: day skipped, overview left alone and says why', async () => {
    await service.importExport(VAULT, exportRows('2026-09-01'), ACTOR)
    const locked = dayPath('Timeline', '2026-09-01')
    const read = vault.readText
    vault.readText = async (v, p) => { if (p === locked) throw new Error('EBUSY'); return read(v, p) }
    const r = await service.importExport(VAULT, [...exportRows('2026-09-01'), ...exportRows('2026-09-02')], ACTOR)
    expect(r.daysSkipped).toEqual([{ date: '2026-09-01', reason: 'Die Datei lässt sich nicht lesen: EBUSY' }])
    expect(r.daysCreated).toBe(1)
    // Rebuilding from the readable days would silently drop the locked day from the overview.
    expect(r.overviewSkipped).toContain('1 Tag(e) lassen sich nicht lesen')
    const overview = vault.files.get(`Timeline/${OVERVIEW_FILE_NAME}`) ?? ''
    expect(overview).toContain('[[Timeline/2026/09/2026-09-01|')
    expect(overview).not.toContain('2026-09-02')
  })

  it('a failed route file is reported once, apart from the days, and written by the next import', async () => {
    const routed = new TimelineService(createMockConfigStore({ routes: true }), vault)
    const geo = dayPath('Timeline', '2026-09-01').replace(/\.md$/, '.geojson')
    const write = vault.writeText
    vault.writeText = async (v, p, c) => { if (p === geo) throw new Error('EPERM'); return write(v, p, c) }
    const first = await routed.importExport(VAULT, exportRows(), ACTOR)
    expect(first.daysCreated).toBe(1)
    expect(first.daysSkipped).toEqual([])
    expect(first.routesSkipped).toHaveLength(1)
    expect(first.routesSkipped?.[0]?.reason).toContain('EPERM')
    expect(vault.files.has(geo)).toBe(false)
    vault.writeText = write
    const second = await routed.importExport(VAULT, exportRows(), ACTOR)
    expect(second.daysUnchanged).toBe(1)
    expect(second.routesSkipped).toBeUndefined()
    expect(vault.files.has(geo)).toBe(true)
  })

  it('reports a route file that still cannot be written on an unchanged day', async () => {
    const routed = new TimelineService(createMockConfigStore({ routes: true }), vault)
    const geo = dayPath('Timeline', '2026-09-01').replace(/\.md$/, '.geojson')
    await routed.importExport(VAULT, exportRows(), ACTOR)
    vault.files.delete(geo)
    const write = vault.writeText
    vault.writeText = async (v, p, c) => { if (p === geo) throw new Error('EBUSY'); return write(v, p, c) }
    const r = await routed.importExport(VAULT, exportRows(), ACTOR)
    expect(r.daysUnchanged).toBe(1)
    expect(r.routesSkipped?.[0]?.reason).toContain('EBUSY')
  })

  it('a day that cannot be written is skipped; the other days and the hooks still run', async () => {
    const bad = dayPath('Timeline', '2026-09-01')
    const write = vault.writeText
    vault.writeText = async (v, p, c) => { if (p === bad) throw new Error('EPERM'); return write(v, p, c) }
    const r = await service.importExport(VAULT, [...exportRows('2026-09-01'), ...exportRows('2026-09-02')], ACTOR)
    expect(r.daysSkipped).toEqual([{ date: '2026-09-01', reason: 'Die Datei lässt sich nicht schreiben: EPERM' }])
    expect(r.daysCreated).toBe(1)
    expect(r.entriesAdded).toBe(2)
    expect(imported).toHaveLength(1)
  })

  it('a failing overview write does not turn a finished import into an error', async () => {
    const write = vault.writeText
    vault.writeText = async (v, p, c) => { if (p.endsWith(OVERVIEW_FILE_NAME)) throw new Error('EPERM'); return write(v, p, c) }
    const r = await service.importExport(VAULT, exportRows(), ACTOR)
    expect(r.daysCreated).toBe(1)
    expect(r.overviewSkipped).toContain('EPERM')
    expect(imported).toHaveLength(1)
  })

  it('never overwrites an own note at the overview path, and says so', async () => {
    const own = '# Meine Übersicht\n\nNur für mich.\n'
    vault.files.set(`Timeline/${OVERVIEW_FILE_NAME}`, own)
    const r = await service.importExport(VAULT, exportRows(), ACTOR)
    expect(r.daysCreated).toBe(1)
    expect(vault.files.get(`Timeline/${OVERVIEW_FILE_NAME}`)).toBe(own)
    expect(r.overviewSkipped).toContain('eigene Notiz')
  })

  it('reads every time in the offset the export gives, not in Berlin', async () => {
    const rows = [{
      startTime: '2026-09-01T20:00:00.000-04:00', endTime: '2026-09-01T21:30:00.000-04:00',
      visit: { topCandidate: { semanticType: 'Unknown', placeID: 'p', placeLocation: 'geo:40.7,-74.0' } },
    }]
    const r = await service.importExport(VAULT, rows, ACTOR)
    expect(r.daysCreated).toBe(1)
    const md = vault.files.get(dayPath('Timeline', '2026-09-01')) ?? ''
    expect(md).toContain('| 20:00–21:30 |')
    expect(md).toContain('<!--tl:v,2026-09-01T20:00:00-04:00,')
    expect(vault.files.has(dayPath('Timeline', '2026-09-02'))).toBe(false)
  })

  it('links a route file only when the day has a trip, and empties an old one', async () => {
    service = new TimelineService(createMockConfigStore({ routes: true }), vault)
    const stayOnly = [exportRows()[1]]
    await service.importExport(VAULT, stayOnly, ACTOR)
    const file = dayPath('Timeline', '2026-09-01')
    expect(vault.files.get(file)).not.toContain('geojson:')
    expect(vault.files.has(file.replace(/\.md$/, '.geojson'))).toBe(false)

    await service.importExport(VAULT, exportRows('2026-09-02'), ACTOR)
    const file2 = dayPath('Timeline', '2026-09-02')
    expect(vault.files.get(file2)).toContain('geojson: [[')
    expect(JSON.parse(vault.files.get(file2.replace(/\.md$/, '.geojson')) ?? '{}').features.length).toBeGreaterThan(0)
  })

  it('leaves a day whose header date does not match its file name', async () => {
    await service.importExport(VAULT, exportRows(), ACTOR)
    const file = dayPath('Timeline', '2026-09-01')
    const text = (vault.files.get(file) ?? '').replace('date: 2026-09-01', 'date: 2026-09-02')
    vault.files.set(file, text)
    const r = await service.importExport(VAULT, [...exportRows(), ...exportRows('2026-09-01', 14)], ACTOR)
    expect(r.daysSkipped).toEqual([{ date: '2026-09-01', reason: expect.stringContaining('passt nicht zum Dateinamen') }])
    expect(vault.files.get(file)).toBe(text)
  })

  it('does not add a stay a later export has made longer', async () => {
    const stay = (end: string) => [{
      startTime: '2026-09-01T18:00:00.000+02:00', endTime: end,
      visit: { topCandidate: { semanticType: 'Unknown', placeID: 'p', placeLocation: 'geo:50.2,8.6' } },
    }]
    await service.importExport(VAULT, stay('2026-09-01T19:00:00.000+02:00'), ACTOR)
    const r = await service.importExport(VAULT, stay('2026-09-01T23:00:00.000+02:00'), ACTOR)
    expect(r).toMatchObject({ entriesAdded: 0, entriesSkipped: 1, daysUnchanged: 1 })
  })

  it('writes route files when routes are on', async () => {
    service = new TimelineService(createMockConfigStore({ routes: true }), vault)
    await service.importExport(VAULT, exportRows(), ACTOR)
    const geo = vault.files.get('Timeline/2026/09/2026-09-01.geojson')
    expect(JSON.parse(geo ?? '{}').features).toHaveLength(1)
    expect(vault.files.get(dayPath('Timeline', '2026-09-01'))).toContain('geojson: [[Timeline/2026/09/2026-09-01.geojson]]')
  })

  it('uses the configured folder', async () => {
    service = new TimelineService(createMockConfigStore({ targetFolder: 'Reisen/Verlauf' }), vault)
    await service.importExport(VAULT, exportRows(), ACTOR)
    expect([...vault.files.keys()]).toContain('Reisen/Verlauf/2026/09/2026-09-01.md')
  })

  it('reports unusable rows and keeps going', async () => {
    const r = await service.importExport(VAULT, [...exportRows(), { startTime: 'x' }, 5], ACTOR)
    expect(r.rowsInvalidTotal).toBe(2)
    expect(r.rowsInvalid.map((i) => i.row)).toEqual([3, 4])
    expect(r.daysCreated).toBe(1)
  })

  it('caps the reported invalid rows', async () => {
    const r = await service.importExport(VAULT, [...exportRows(), ...Array.from({ length: 80 }, () => 1)], ACTOR)
    expect(r.rowsInvalidTotal).toBe(80)
    expect(r.rowsInvalid).toHaveLength(50)
  })

  it('imports the semanticSegments format and does not duplicate a stay exported in both formats', async () => {
    const segments = {
      semanticSegments: [{
        startTime: '2026-09-01T18:20:00.000+02:00', endTime: '2026-09-01T19:30:00.000+02:00',
        startTimeTimezoneUtcOffsetMinutes: 120, endTimeTimezoneUtcOffsetMinutes: 120,
        visit: { topCandidate: { semanticType: 'UNKNOWN', placeLocation: { latLng: '50.2°, 8.6°' } } },
      }],
    }
    const first = await service.importExport(VAULT, exportRows(), ACTOR)
    expect(first.entriesAdded).toBe(2)
    const second = await service.importExport(VAULT, segments, ACTOR)
    expect(second.entriesAdded).toBe(0)
    expect(second.entriesSkipped).toBe(1)
    expect(second.daysUnchanged).toBe(1)
  })

  it('names the found keys when the file is neither format', async () => {
    await expect(service.importExport(VAULT, { foo: 1 }, ACTOR)).rejects.toThrow(/Gefunden: "foo"/)
  })

  it('refuses a format it cannot read before writing anything', async () => {
    await expect(service.importExport(VAULT, { foo: 1 }, ACTOR)).rejects.toThrow(TimelineFormatError)
    expect(vault.writes).toEqual([])
  })

  it('refuses too many days', async () => {
    const rows: unknown[] = []
    const start = Date.UTC(2020, 0, 1)
    for (let i = 0; i < 1001; i++) {
      const d = new Date(start + i * 86400000).toISOString().slice(0, 10)
      rows.push(...exportRows(d).slice(1))
    }
    await expect(service.importExport(VAULT, rows, ACTOR)).rejects.toThrow(TimelineTooManyDaysError)
    expect(vault.writes).toEqual([])
  })

  it('runs two imports on one vault one after the other', async () => {
    const [a, b] = await Promise.all([
      service.importExport(VAULT, exportRows(), ACTOR),
      service.importExport(VAULT, exportRows(), ACTOR),
    ])
    expect(a.daysCreated + b.daysCreated).toBe(1)
    expect(a.daysUnchanged + b.daysUnchanged).toBe(1)
    expect((vault.files.get(dayPath('Timeline', '2026-09-01')) ?? '').match(/<!--tl:/g)).toHaveLength(2)
  })

  describe('setConfig', () => {
    it('cleans the folder and keeps the other fields', async () => {
      const cfg = await service.setConfig(VAULT, { targetFolder: ' /Reisen/Verlauf/ ', routes: true })
      expect(cfg).toEqual({ vaultId: VAULT, targetFolder: 'Reisen/Verlauf', geocoder: 'none', routes: true, googleKeySet: false })
    })

    it.each(['', '..', 'a/../b', '.hidden', 'a/.git', 'a:b', 'x'.repeat(300)])('refuses the folder %j', async (folder) => {
      await expect(service.setConfig(VAULT, { targetFolder: folder })).rejects.toThrow(TimelineConfigError)
    })
  })

  describe('own target vault', () => {
    const owns = (ownerId: string, vaultId: string) => ownerId === 'u1' && vaultId === VAULT

    function guarded(initial: Partial<TimelineConfig> = {}) {
      return new TimelineService(createMockConfigStore(initial), vault, {}, undefined, owns)
    }

    it('imports into the chosen vault of the user', async () => {
      const r = await guarded().importExport('u1', exportRows(), ACTOR)
      expect(r.daysCreated).toBe(1)
    })

    it('refuses an import without a chosen vault', async () => {
      await expect(guarded({ vaultId: null }).importExport('u1', exportRows(), ACTOR)).rejects.toThrow(TimelineConfigError)
    })

    it('refuses an import when the chosen vault is not the user\'s own (any more)', async () => {
      await expect(guarded().importExport('u2', exportRows(), ACTOR)).rejects.toThrow(TimelineVaultNotFoundError)
      expect(vault.writes).toEqual([])
    })

    it('refuses to choose a foreign or unknown vault, and lets the choice be cleared', async () => {
      const s = guarded()
      await expect(s.setConfig('u1', { vaultId: '0123456789ab' })).rejects.toThrow(TimelineVaultNotFoundError)
      expect((await s.setConfig('u1', { vaultId: VAULT })).vaultId).toBe(VAULT)
      expect((await s.setConfig('u1', { vaultId: null })).vaultId).toBeNull()
    })
  })
})
