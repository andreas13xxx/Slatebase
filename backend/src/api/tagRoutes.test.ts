import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { createTagRoutes } from './tagRoutes.js'
import type { ITagRenameService } from '../link-index/index.js'
import type { ILogger } from '../logger/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'

function createApp(withSession = true) {
  const renameTag = vi.fn(async () => ({ renamedFiles: [{ path: 'a.md', replacements: 1 }], failedFiles: [] }))
  const publish = vi.fn()
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ILogger
  const accessControl = { getUsersWithAccess: async () => ['u1'] } as unknown as IVaultAccessControl
  const routes = createTagRoutes({
    tagRenameService: { renameTag } as ITagRenameService,
    publisher: { eventBus: { publish } as unknown as IEventBus, accessControl, logger },
    accessControl,
    logger,
  })
  const app = new Hono()
  app.use('*', async (c, next) => {
    if (withSession) (c as unknown as { set(key: string, value: unknown): void }).set('session', { userId: 'u1', username: 'u' })
    await next()
  })
  app.route('/api/v1', routes)
  return { app, renameTag, publish }
}

function post(app: Hono, body: unknown) {
  return app.request('/api/v1/vaults/v1/tags/rename', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } })
}

describe('POST /vaults/:vaultId/tags/rename', () => {
  it('renames, drops a typed # and announces every changed note', async () => {
    const { app, renameTag, publish } = createApp()
    const res = await post(app, { from: '#old', to: 'new/sub' })
    expect(res.status).toBe(200)
    expect(renameTag).toHaveBeenCalledWith('v1', 'old', 'new/sub')
    expect(publish).toHaveBeenCalledTimes(1)
  })

  it.each([
    [{ from: 'a', to: 'a' }],
    [{ from: 'a', to: '1bad' }],
    [{ from: 'a', to: 'x//y' }],
    [{ from: 'a' }],
    [{ from: 'a', to: 'b', extra: 1 }],
  ])('refuses %j with 400', async (body) => {
    const { app, renameTag } = createApp()
    const res = await post(app, body)
    expect(res.status).toBe(400)
    expect(renameTag).not.toHaveBeenCalled()
  })

  it('refuses a body that is not JSON', async () => {
    const { app } = createApp()
    expect((await post(app, 'nope')).status).toBe(400)
  })

  it('answers 401 without a session', async () => {
    const { app } = createApp(false)
    expect((await post(app, { from: 'a', to: 'b' })).status).toBe(401)
  })
})
