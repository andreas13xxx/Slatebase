// Integration tests for timelineRoutes — config and import

import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { TimelineFormatError } from '@slatebase/shared-contracts'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import { DEFAULT_TIMELINE_CONFIG, TimelineConfigError, TimelineTooManyDaysError } from '../timeline/index.js'
import type { ITimelineService, TimelineImportResult } from '../timeline/index.js'
import { createTimelineRoutes } from './timelineRoutes.js'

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
    ...overrides,
  }
}

function createTestApp(service: ITimelineService, session: SessionContext | null = { userId: 'u1', username: 'andreas', role: 'user', sessionId: 's1' }) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    if (session) c.set('session' as never, session as never)
    return next()
  })
  app.route('/api/v1', createTimelineRoutes({ service, logger: createMockLogger() }))
  return app
}

const upload = (app: Hono, content: string, vaultId = VAULT, field = 'file') => {
  const form = new FormData()
  form.append(field, new File([content], 'Timeline.json', { type: 'application/json' }))
  return app.request(`/api/v1/vaults/${vaultId}/timeline/import`, { method: 'POST', body: form })
}

describe('timelineRoutes — config', () => {
  it('GET returns the settings', async () => {
    const res = await createTestApp(createMockService()).request(`/api/v1/vaults/${VAULT}/timeline/config`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(DEFAULT_TIMELINE_CONFIG)
  })

  it('PUT passes only the fields that were sent', async () => {
    let seen: unknown
    const app = createTestApp(createMockService({ setConfig: async (_v, patch) => { seen = patch; return { ...DEFAULT_TIMELINE_CONFIG, ...patch } } }))
    const res = await app.request(`/api/v1/vaults/${VAULT}/timeline/config`, {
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
    const res = await createTestApp(createMockService()).request(`/api/v1/vaults/${VAULT}/timeline/config`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    expect(res.status).toBe(400)
    expect((await res.json()) as { code: string }).toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('PUT rejects a body that is not JSON', async () => {
    const res = await createTestApp(createMockService()).request(`/api/v1/vaults/${VAULT}/timeline/config`, { method: 'PUT', body: 'nope' })
    expect(res.status).toBe(400)
  })

  it('PUT maps a refused folder to 400 with the reason', async () => {
    const app = createTestApp(createMockService({ setConfig: async () => { throw new TimelineConfigError('Der Zielordner darf nicht leer sein') } }))
    const res = await app.request(`/api/v1/vaults/${VAULT}/timeline/config`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targetFolder: '..' }),
    })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { message: string }).message).toBe('Der Zielordner darf nicht leer sein')
  })

  it('rejects a vault id that is not valid', async () => {
    const res = await createTestApp(createMockService()).request('/api/v1/vaults/..%2Fx/timeline/config')
    expect(res.status).toBe(400)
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
    const res = await createTestApp(createMockService()).request(`/api/v1/vaults/${VAULT}/timeline/import`, { method: 'POST', body: '[]' })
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
    const res = await app.request(`/api/v1/vaults/${VAULT}/timeline/import`, {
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
