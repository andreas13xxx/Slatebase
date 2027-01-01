import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { createBasesRoutes } from './basesRoutes'
import type { ILinkIndex, BaseQuerySpec, BaseQueryResult } from '../link-index/index.js'
import type { ILogger } from '../logger/index.js'

function createMockLogger(): ILogger {
  const noop = (): void => {}
  return { debug: noop, info: noop, warn: noop, error: noop, child: () => createMockLogger() } as unknown as ILogger
}

function createMockLinkIndex(overrides: Partial<ILinkIndex> = {}): ILinkIndex {
  return {
    rebuild: async () => {},
    updateFile: async () => {},
    removeFile: async () => {},
    renameFile: async () => {},
    renameDirectory: async () => {},
    getForwardLinks: () => [],
    getBacklinks: () => [],
    getFilesLinkingByName: () => [],
    getGraph: () => ({ nodes: [], edges: [] }),
    getGraphMeta: () => ({ tags: [], propertyKeys: [] }),
    isReady: () => true,
    getFilesByProperty: () => [],
    getPropertyKeys: () => [],
    getPropertyValues: () => [],
    queryByProperties: () => [],
    queryForBase: async () => ({ rows: [], total: 0 }),
    ...overrides,
  }
}

function createTestApp(options: { linkIndex?: ILinkIndex | undefined } = {}) {
  const linkIndex = 'linkIndex' in options ? options.linkIndex : createMockLinkIndex()
  const app = new Hono()
  const routes = createBasesRoutes({
    linkIndexResolver: async () => linkIndex,
    logger: createMockLogger(),
  })
  app.route('/api/v1', routes)
  return app
}

async function postQuery(app: Hono, body: unknown): Promise<Response> {
  return app.request('/api/v1/vaults/vault-1/bases/query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('Bases Query Route', () => {
  it('resolves a query to rows and forwards the parsed spec', async () => {
    let seen: BaseQuerySpec | undefined
    const result: BaseQueryResult = {
      rows: [{ path: 'Tasks/a.md', fileName: 'a', values: { status: ['open'] } }],
      total: 1,
    }
    const linkIndex = createMockLinkIndex({
      queryForBase: async (spec) => {
        seen = spec
        return result
      },
    })
    const app = createTestApp({ linkIndex })

    const res = await postQuery(app, {
      filters: { and: [{ property: 'status', op: 'eq', value: 'open' }] },
      columns: ['status'],
      sort: [{ column: 'file.name', direction: 'asc' }],
    })

    expect(res.status).toBe(200)
    const body = await res.json() as BaseQueryResult
    expect(body.total).toBe(1)
    expect(body.rows[0]?.path).toBe('Tasks/a.md')
    expect(seen?.columns).toEqual(['status'])
    expect(seen?.sort).toEqual([{ column: 'file.name', direction: 'asc' }])
    expect(seen?.filters).toEqual({ and: [{ property: 'status', op: 'eq', value: 'open' }] })
  })

  it('forwards linkFields and rejects an unknown field', async () => {
    let seen: BaseQuerySpec | undefined
    const linkIndex = createMockLinkIndex({
      queryForBase: async (spec) => {
        seen = spec
        return { rows: [], total: 0 }
      },
    })
    const app = createTestApp({ linkIndex })

    expect((await postQuery(app, { columns: [], linkFields: ['file.backlinks'] })).status).toBe(200)
    expect(seen?.linkFields).toEqual(['file.backlinks'])
    expect((await postQuery(app, { columns: [], linkFields: ['file.name'] })).status).toBe(400)
  })

  it('forwards allProperties and rejects a non-boolean value', async () => {
    let seen: BaseQuerySpec | undefined
    const linkIndex = createMockLinkIndex({
      queryForBase: async (spec) => {
        seen = spec
        return { rows: [], total: 0 }
      },
    })
    const app = createTestApp({ linkIndex })

    expect((await postQuery(app, { columns: [], allProperties: true })).status).toBe(200)
    expect(seen?.allProperties).toBe(true)
    expect((await postQuery(app, { columns: [], allProperties: 'yes' })).status).toBe(400)
  })

  it('accepts a query without filters (whole-vault base)', async () => {
    const app = createTestApp()
    const res = await postQuery(app, { columns: ['status'] })
    expect(res.status).toBe(200)
  })

  it('returns 503 when the link index is not ready', async () => {
    const linkIndex = createMockLinkIndex({ isReady: () => false })
    const app = createTestApp({ linkIndex })
    const res = await postQuery(app, { columns: [] })
    expect(res.status).toBe(503)
  })

  it('returns 400 on invalid JSON', async () => {
    const app = createTestApp()
    const res = await postQuery(app, '{ not json')
    expect(res.status).toBe(400)
  })

  it('returns 400 when columns is missing', async () => {
    const app = createTestApp()
    const res = await postQuery(app, { sort: [] })
    expect(res.status).toBe(400)
  })

  it('returns 400 on an invalid operator', async () => {
    const app = createTestApp()
    const res = await postQuery(app, {
      filters: { property: 'x', op: 'between' },
      columns: [],
    })
    expect(res.status).toBe(400)
  })

  it.each([
    ['limit above 1000', { columns: [], limit: 1001 }],
    ['more than 50 columns', { columns: Array.from({ length: 51 }, (_, i) => `c${i}`) }],
    ['an over-long column id', { columns: ['x'.repeat(201)] }],
    ['an over-long value', { columns: [], filters: { property: 'x', value: 'v'.repeat(1001) } }],
    ['an unknown file field', { columns: [], filters: { file: 'size' } }],
    ['an empty condition', { columns: [], filters: {} }],
    ['a condition with two targets', { columns: [], filters: { tag: 'a', property: 'b' } }],
  ])('returns 400 for %s', async (_label, body) => {
    const res = await postQuery(createTestApp(), body)
    expect(res.status).toBe(400)
    const json = await res.json() as { code: string; message: string; timestamp: string }
    expect(json.code).toBe('VALIDATION_ERROR')
    expect(typeof json.timestamp).toBe('string')
  })

  it('returns 400 for a filter nested deeper than 16 levels', async () => {
    let node: unknown = { tag: 'x' }
    for (let i = 0; i < 17; i++) node = { and: [node] }
    expect((await postQuery(createTestApp(), { columns: [], filters: node })).status).toBe(400)
  })

  it('validates the body before it checks the index', async () => {
    const app = createTestApp({ linkIndex: createMockLinkIndex({ isReady: () => false }) })
    expect((await postQuery(app, '{ not json')).status).toBe(400)
  })

  it('returns 500 when the query throws', async () => {
    const linkIndex = createMockLinkIndex({
      queryForBase: async () => { throw new Error('boom') },
    })
    const app = createTestApp({ linkIndex })
    const res = await postQuery(app, { columns: [] })
    expect(res.status).toBe(500)
  })
})
