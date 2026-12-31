// Integration tests for timelineRoutes — config and import

import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { TimelineFormatError } from '@slatebase/shared-contracts'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import { DEFAULT_TIMELINE_CONFIG as BASE_CONFIG, TimelineConfigError, TimelineTooManyDaysError, TimelineVaultNotFoundError } from '../timeline/index.js'
import { GeocoderAuthError, GeocoderQuotaError, GeocoderTransientError, TimelineConflictError, TimelineNotFoundError } from '../timeline/index.js'
import type { ITimelineEditor, ITimelineService, TimelineDayView, TimelineImportResult } from '../timeline/index.js'
import { TimelineEditor, TimelineService } from '../timeline/index.js'
import type { ITimelineVaultAccess, TimelineConfig } from '../timeline/index.js'
import { createTimelineRoutes } from './timelineRoutes.js'

const DEFAULT_TIMELINE_CONFIG = { ...BASE_CONFIG, googleKeySet: false }
const VAULT = 'abcdef012345'
const EMPTY_RESULT: TimelineImportResult = {
  daysCreated: 1, daysUpdated: 0, daysUnchanged: 0, daysSkipped: [], entriesAdded: 2, entriesSkipped: 0,
  rowsInvalid: [], rowsInvalidTotal: 0, rowsIgnored: 0,
}

function createMockLogger(): ILogger {
  return { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
}

function createMockService(overrides: Partial<ITimelineService> = {}): ITimelineService {
  return {
    getConfig: async () => DEFAULT_TIMELINE_CONFIG,
    setConfig: async (_v, patch) => ({ ...DEFAULT_TIMELINE_CONFIG, ...patch }),
    importExport: async () => EMPTY_RESULT,
    setGoogleKey: async () => {},
    removeGoogleKey: async () => {},
    getNamingStatus: () => ({ state: 'idle', done: 0, total: 0, failed: 0, filesChanged: 0 }),
    startNaming: async () => ({ state: 'running', done: 0, total: 0, failed: 0, filesChanged: 0 }),
    ...overrides,
  }
}

const DAY: TimelineDayView = { date: '2026-09-01', exists: true, etag: 'abc', entries: [] }

function createMockEditor(overrides: Partial<ITimelineEditor> = {}): ITimelineEditor {
  return {
    listDays: async () => ['2026-09-01'],
    getDay: async () => DAY,
    patch: async () => DAY,
    remove: async () => DAY,
    add: async () => DAY,
    nearby: async () => [{ label: 'Café', name: 'Café', point: { lat: 1, lon: 2 } }],
    ...overrides,
  }
}

function createTestApp(service: ITimelineService, session: SessionContext | null = { userId: 'u1', username: 'andreas', role: 'user', sessionId: 's1' }, editor: ITimelineEditor = createMockEditor()) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    if (session) c.set('session' as never, session as never)
    return next()
  })
  app.route('/api/v1', createTimelineRoutes({ service, editor, logger: createMockLogger() }))
  return app
}

const upload = (app: Hono, content: string, _unused = '', field = 'file') => {
  const form = new FormData()
  form.append(field, new File([content], 'Timeline.json', { type: 'application/json' }))
  return app.request(`/api/v1/timeline/import`, { method: 'POST', body: form })
}

describe('timelineRoutes — config', () => {
  it('GET returns the settings', async () => {
    const res = await createTestApp(createMockService()).request(`/api/v1/timeline/config`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(DEFAULT_TIMELINE_CONFIG)
  })

  it('PUT passes only the fields that were sent', async () => {
    let seen: unknown
    const app = createTestApp(createMockService({ setConfig: async (_v, patch) => { seen = patch; return { ...DEFAULT_TIMELINE_CONFIG, ...patch } } }))
    const res = await app.request(`/api/v1/timeline/config`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ routes: true }),
    })
    expect(res.status).toBe(200)
    expect(seen).toEqual({ routes: true })
  })

  it.each([
    ['unknown key', { nope: 1 }],
    ['bad geocoder', { geocoder: 'bing' }],
    ['bad routes', { routes: 'yes' }],
    ['folder too long', { targetFolder: 'x'.repeat(500) }],
  ])('PUT rejects %s with 400', async (_name, body) => {
    const res = await createTestApp(createMockService()).request(`/api/v1/timeline/config`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('PUT rejects a body that is not JSON', async () => {
    const res = await createTestApp(createMockService()).request(`/api/v1/timeline/config`, { method: 'PUT', body: 'nope' })
    expect(res.status).toBe(400)
  })

  it('PUT maps a refused folder to 400 with the reason', async () => {
    const app = createTestApp(createMockService({ setConfig: async () => { throw new TimelineConfigError('Der Zielordner darf nicht leer sein') } }))
    const res = await app.request(`/api/v1/timeline/config`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetFolder: '..' }),
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toBe('Der Zielordner darf nicht leer sein')
  })

  it('answers 401 without a session', async () => {
    const res = await createTestApp(createMockService(), null).request('/api/v1/timeline/config')
    expect(res.status).toBe(401)
  })

  it('scopes every call to the session user, never to an id from the path', async () => {
    let seen: string | undefined
    const app = createTestApp(createMockService({ getConfig: async (ownerId) => { seen = ownerId; return DEFAULT_TIMELINE_CONFIG } }))
    await app.request('/api/v1/timeline/config')
    expect(seen).toBe('u1')
  })

  it('PUT passes the target vault and rejects a malformed vault id', async () => {
    let seen: unknown
    const app = createTestApp(createMockService({ setConfig: async (_o, patch) => { seen = patch; return { ...DEFAULT_TIMELINE_CONFIG, ...patch } } }))
    const put = (body: unknown) => app.request('/api/v1/timeline/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    expect((await put({ vaultId: '../x' })).status).toBe(400)
    expect((await put({ vaultId: VAULT })).status).toBe(200)
    expect(seen).toEqual({ vaultId: VAULT })
  })

  it('PUT answers 404 for a vault that is not the user\'s own', async () => {
    const app = createTestApp(createMockService({ setConfig: async () => { throw new TimelineVaultNotFoundError() } }))
    const res = await app.request('/api/v1/timeline/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vaultId: VAULT }) })
    expect(res.status).toBe(404)
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'VAULT_NOT_FOUND' })
  })
})

describe('timelineRoutes — import', () => {
  it('hands the parsed JSON and the actor to the service', async () => {
    let seen: { json: unknown; actor: unknown } | undefined
    const app = createTestApp(createMockService({ importExport: async (_v, json, actor) => { seen = { json, actor }; return EMPTY_RESULT } }))
    const res = await upload(app, '[{"a":1}]')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(EMPTY_RESULT)
    expect(seen).toEqual({ json: [{ a: 1 }], actor: { userId: 'u1', username: 'andreas' } })
  })

  it('refuses a request without a file', async () => {
    const res = await upload(createTestApp(createMockService()), '[]', VAULT, 'other')
    expect(res.status).toBe(400)
  })

  it('refuses a body that is not multipart', async () => {
    const res = await createTestApp(createMockService()).request(`/api/v1/timeline/import`, { method: 'POST', body: '[]' })
    expect(res.status).toBe(400)
  })

  it('says why a file is not JSON', async () => {
    const res = await upload(createTestApp(createMockService()), '{not json')
    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: string; message: string }
    expect(body.code).toBe('TIMELINE_FORMAT')
    expect(body.message).toContain('kein gültiges JSON')
  })

  it('maps an unreadable export to 400 with the reason', async () => {
    const app = createTestApp(createMockService({ importExport: async () => { throw new TimelineFormatError('Die Datei muss eine JSON-Liste sein') } }))
    const res = await upload(app, '{}')
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toContain('JSON-Liste')
  })

  it('maps too many days to 413', async () => {
    const app = createTestApp(createMockService({ importExport: async () => { throw new TimelineTooManyDaysError(2000, 1000) } }))
    expect((await upload(app, '[]')).status).toBe(413)
  })

  it('refuses a body above the limit', async () => {
    const app = createTestApp(createMockService())
    const res = await app.request(`/api/v1/timeline/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(60 * 1024 * 1024) },
      body: 'x',
    })
    expect(res.status).toBe(413)
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'TIMELINE_TOO_LARGE' })
  })

  it('answers 401 without a session', async () => {
    const res = await upload(createTestApp(createMockService(), null), '[]')
    expect(res.status).toBe(401)
  })

  it('answers 500 without details when the service fails', async () => {
    const app = createTestApp(createMockService({ importExport: async () => { throw new Error('disk on fire /secret/path') } }))
    const res = await upload(app, '[]')
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
  })
})

describe('timelineRoutes — place names', () => {
  const put = (app: Hono, body: unknown) => app.request(`/api/v1/timeline/google-key`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })

  it('stores a key and answers without it', async () => {
    let seen = ''
    const app = createTestApp(createMockService({
      setGoogleKey: async (_v, key) => { seen = key },
      getConfig: async () => ({ ...DEFAULT_TIMELINE_CONFIG, googleKeySet: true }),
    }))
    const res = await put(app, { key: 'KEY' })
    expect(res.status).toBe(200)
    expect(seen).toBe('KEY')
    const text = await res.text()
    expect(text).not.toContain('KEY"')
    expect(JSON.parse(text)).toMatchObject({ googleKeySet: true })
  })

  it('refuses a missing, empty or unknown key field', async () => {
    const app = createTestApp(createMockService())
    expect((await put(app, {})).status).toBe(400)
    expect((await put(app, { key: '' })).status).toBe(400)
    expect((await put(app, { key: 'k', extra: 1 })).status).toBe(400)
    expect((await put(app, { key: 'x'.repeat(500) })).status).toBe(400)
  })

  it('says why Google refuses the key', async () => {
    const app = createTestApp(createMockService({ setGoogleKey: async () => { throw new TimelineConfigError('Der Schlüssel funktioniert nicht: (403)') } }))
    const res = await put(app, { key: 'BAD' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toContain('funktioniert nicht')
  })

  it('removes the key', async () => {
    let removed = false
    const app = createTestApp(createMockService({ removeGoogleKey: async () => { removed = true } }))
    const res = await app.request(`/api/v1/timeline/google-key`, { method: 'DELETE' })
    expect(res.status).toBe(200)
    expect(removed).toBe(true)
  })

  it('reads the naming status and starts a run with 202', async () => {
    const app = createTestApp(createMockService())
    const status = await app.request(`/api/v1/timeline/names`)
    expect(await status.json()).toMatchObject({ state: 'idle' })
    const start = await app.request(`/api/v1/timeline/names`, { method: 'POST' })
    expect(start.status).toBe(202)
    expect(await start.json()).toMatchObject({ state: 'running' })
  })

  it('says why a run cannot start', async () => {
    const app = createTestApp(createMockService({ startNaming: async () => { throw new TimelineConfigError('Ortsnamen sind ausgeschaltet') } }))
    const res = await app.request(`/api/v1/timeline/names`, { method: 'POST' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toBe('Ortsnamen sind ausgeschaltet')
  })
})

describe('timelineRoutes — editing a day', () => {
  const base = `/api/v1/timeline`
  const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const app = (editor: Partial<ITimelineEditor> = {}) => createTestApp(createMockService(), undefined, createMockEditor(editor))

  it('lists the days and reads one', async () => {
    const a = app()
    expect(await (await a.request(`${base}/days`)).json()).toEqual({ days: ['2026-09-01'] })
    expect(await (await a.request(`${base}/days/2026-09-01`)).json()).toEqual(DAY)
  })

  it('refuses a date that is not a date', async () => {
    for (const bad of ['2026-9-1', 'x', '2026-09-01%2F..', '2026-99-99', '2026-02-30']) {
      expect((await app().request(`${base}/days/${bad}`)).status).toBe(400)
    }
  })

  it('changes an entry and passes the version and the actor', async () => {
    let seen: unknown[] = []
    const a = app({ patch: async (...args) => { seen = args; return DAY } })
    const res = await a.request(`${base}/days/2026-09-01/entries/v,2026-09-01T18:55`, json('PATCH', { etag: 'abc', name: 'Bei Oma', point: { lat: 1, lon: 2 } }))
    expect(res.status).toBe(200)
    expect(seen).toEqual(['u1', '2026-09-01', 'v,2026-09-01T18:55', { name: 'Bei Oma', point: { lat: 1, lon: 2 } }, 'abc', { userId: 'u1', username: 'andreas' }])
  })

  it.each([
    ['no version', { name: 'x' }],
    ['nothing to change', { etag: 'abc' }],
    ['unknown field', { etag: 'abc', name: 'x', evil: 1 }],
    ['bad mode', { etag: 'abc', mode: 'rocket' }],
    ['point out of range', { etag: 'abc', point: { lat: 91, lon: 0 } }],
  ])('refuses a change with %s', async (_name, body) => {
    expect((await app().request(`${base}/days/2026-09-01/entries/v,2026-09-01T18:55`, json('PATCH', body))).status).toBe(400)
  })

  it('refuses a key that is not an entry key', async () => {
    const res = await app().request(`${base}/days/2026-09-01/entries/..%2Fx`, json('PATCH', { etag: 'a', name: 'x' }))
    expect(res.status).toBe(400)
  })

  it('deletes with the version in the query, and asks for it', async () => {
    let seen: unknown[] = []
    const a = app({ remove: async (...args) => { seen = args; return DAY } })
    expect((await a.request(`${base}/days/2026-09-01/entries/t,2026-09-01T18:35`, { method: 'DELETE' })).status).toBe(400)
    expect((await a.request(`${base}/days/2026-09-01/entries/t,2026-09-01T18:35?etag=abc`, { method: 'DELETE' })).status).toBe(200)
    expect(seen.slice(0, 4)).toEqual(['u1', '2026-09-01', 't,2026-09-01T18:35', 'abc'])
  })

  it('adds an entry', async () => {
    let seen: unknown
    const a = app({ add: async (_v, _d, data) => { seen = data; return DAY } })
    const res = await a.request(`${base}/days/2026-09-01/entries`, json('POST', { etag: 'none', kind: 'visit', startTime: '08:00', endTime: '09:00', point: { lat: 1, lon: 2 }, name: 'Frühstück' }))
    expect(res.status).toBe(200)
    expect(seen).toEqual({ kind: 'visit', startTime: '08:00', endTime: '09:00', point: { lat: 1, lon: 2 }, name: 'Frühstück' })
    expect((await a.request(`${base}/days/2026-09-01/entries`, json('POST', { etag: 'none', kind: 'visit', startTime: '8:00', endTime: '09:00' }))).status).toBe(400)
  })

  it('maps a conflict to 409, a missing entry to 404 and a refused change to 400, each with the reason', async () => {
    const entry = `${base}/days/2026-09-01/entries/v,2026-09-01T18:55`
    const body = json('PATCH', { etag: 'abc', name: 'x' })
    const conflict = await app({ patch: async () => { throw new TimelineConflictError() } }).request(entry, body)
    expect(conflict.status).toBe(409)
    expect(((await conflict.json()) as { message: string }).message).toContain('geändert')
    expect((await app({ patch: async () => { throw new TimelineNotFoundError('Diesen Eintrag gibt es nicht mehr.') } }).request(entry, body)).status).toBe(404)
    expect((await app({ patch: async () => { throw new TimelineConfigError('passt nicht') } }).request(entry, body)).status).toBe(400)
  })

  it('refuses a name for a home stay with a 400 that says why (real service and editor)', async () => {
    const files = new Map<string, string>()
    const vault: ITimelineVaultAccess = {
      readText: async (_v, p) => files.get(p) ?? null,
      writeText: async (_v, p, c) => { files.set(p, c) },
      listFiles: async (_v, folder) => [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).sort(),
    }
    const cfg: TimelineConfig = { ...BASE_CONFIG, vaultId: VAULT }
    const store = {
      listOwnerIds: async () => [], clearVault: async () => 0, removeOwner: async () => {}, importIfAbsent: async () => false,
      get: async () => cfg, patch: async () => cfg,
    }
    const svc = new TimelineService(store, vault)
    const ed = new TimelineEditor({
      target: (o) => svc.target(o), vault, withLock: (v, fn) => svc.withLock(v, fn),
      rebuildOverview: (v, f) => svc.rebuildOverview(v, f), getGeocoder: async () => null, hooks: {},
    })
    await svc.importExport('u1', [{
      startTime: '2026-09-01T19:00:00.000+02:00', endTime: '2026-09-02T07:00:00.000+02:00',
      visit: { topCandidate: { semanticType: 'Home', placeID: 'h', placeLocation: 'geo:50.1464,8.4936' } },
    }], { userId: 'u1', username: 'andreas' })
    const day = await ed.getDay('u1', '2026-09-01')
    const key = day.entries[0]?.key ?? ''
    const a = createTestApp(createMockService(), undefined, ed)
    const res = await a.request(`${base}/days/2026-09-01/entries/${encodeURIComponent(key)}`, json('PATCH', { etag: day.etag, name: 'Bei Oma' }))
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toContain('Zuhause und Arbeit')
  })

  it('searches near a point', async () => {
    let seen: unknown[] = []
    const a = app({ nearby: async (...args) => { seen = args; return [] } })
    expect((await a.request(`${base}/nearby?lat=50.1&lon=8.6&q=Caf%C3%A9`)).status).toBe(200)
    expect(seen).toEqual(['u1', { lat: 50.1, lon: 8.6 }, 'Café'])
    expect((await a.request(`${base}/nearby?lat=95&lon=8.6`)).status).toBe(400)
    expect((await a.request(`${base}/nearby?lat=x&lon=8.6`)).status).toBe(400)
    expect((await a.request(`${base}/nearby`)).status).toBe(400)
  })

  it('maps what the geocoder says: key refused 400, limit 429, down 502', async () => {
    const url = `${base}/nearby?lat=50&lon=8`
    expect((await app({ nearby: async () => { throw new GeocoderAuthError('Google lehnt ab (403)') } }).request(url)).status).toBe(400)
    expect((await app({ nearby: async () => { throw new GeocoderQuotaError('Limit') } }).request(url)).status).toBe(429)
    expect((await app({ nearby: async () => { throw new GeocoderTransientError('offline') } }).request(url)).status).toBe(502)
  })
})
