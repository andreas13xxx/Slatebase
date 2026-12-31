// Route behaviour added by audit 9a: RE2 refusal, replace side effects.

import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { ISearchService, IReplaceService, ReplaceResponse } from '../search/index.js'
import { ReplaceService } from '../search/index.js'
import type { IEventBus } from '../realtime/types.js'
import { createSearchRoutes } from './searchRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const session: SessionContext = { userId: 'u1', username: 'tester', role: 'user', sessionId: 's1' }
const access = { getUsersWithAccess: async () => ['u1'] } as unknown as IVaultAccessControl

function makeApp(replaceService: IReplaceService, withSideEffects = true) {
  const publish = vi.fn()
  const record = vi.fn()
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('session' as never, session as never); return next() })
  app.route('/api/v1', createSearchRoutes({
    searchService: {} as ISearchService,
    replaceService,
    vaultAccessControl: access,
    logger,
    ...(withSideEffects ? { publisher: { eventBus: { publish } as unknown as IEventBus, accessControl: access, logger }, activityService: { record } } : {}),
  }))
  return { app, publish, record }
}

function post(app: Hono, body: unknown) {
  return app.request('/api/v1/vaults/v1/replace', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

describe('replace route (audit 9a)', () => {
  it('answers 400 INVALID_REGEX with the reason for a pattern the safe engine cannot run', async () => {
    const vault = { getVaultTree: async () => ({ name: 'r', path: '', type: 'directory', children: [] }) }
    const { app } = makeApp(new ReplaceService(vault as never, logger))
    const res = await post(app, { query: 'foo(?=bar)', replacement: 'x', caseSensitive: true, regex: true })
    expect(res.status).toBe(400)
    const body = await res.json() as { code: string; message: string }
    expect(body.code).toBe('INVALID_REGEX')
    expect(body.message).toContain('lookahead')
  })

  it('publishes vault:change and records note.edited for each rewritten file', async () => {
    const response: ReplaceResponse = {
      totalReplacements: 3, fileCount: 2, failed: [],
      files: [{ path: 'a.md', replacements: 1 }, { path: 'b/c.md', replacements: 2 }],
    }
    const { app, publish, record } = makeApp({ replace: async () => response })
    const res = await post(app, { query: 'foo', replacement: 'x', caseSensitive: true, regex: false })
    expect(res.status).toBe(200)
    expect(publish.mock.calls.map((c) => (c[0] as { payload: { path: string; action: string } }).payload)).toEqual([
      expect.objectContaining({ path: 'a.md', action: 'saved' }),
      expect.objectContaining({ path: 'b/c.md', action: 'saved' }),
    ])
    expect(record).toHaveBeenCalledWith('v1', expect.objectContaining({ type: 'note.edited', path: 'b/c.md', user: 'tester' }))
    expect(record).toHaveBeenCalledTimes(2)
  })
})
