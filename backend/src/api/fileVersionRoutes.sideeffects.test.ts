import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { createFileVersionRoutes } from './fileVersionRoutes.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { IVersionService } from '../version/types.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('version restore side effects', () => {
  it('re-indexes the restored note, records it and survives a failing notification', async () => {
    const indexed: Array<[string, string]> = []
    const activity: string[] = []
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('session' as never, { userId: 'u', username: 'n', role: 'user', sessionId: 's' } as never); return next() })
    app.route('/api/v1', createFileVersionRoutes({
      versionService: {
        restoreVersion: async () => {},
        getVersionContent: async () => Buffer.from('[[old-link]]'),
      } as unknown as IVersionService,
      accessControl: { getUsersWithAccess: async () => { throw new Error('boom') } } as unknown as IVaultAccessControl,
      vaultRegistry: { findById: () => ({ id: 'v', name: 'V', storagePath: '/tmp/x', createdAt: '', ownerId: 'u' }) } as unknown as IVaultRegistry,
      eventBus: { publish: () => {} } as unknown as IEventBus,
      logger,
      linkIndexHook: { onFileSaved: (_v, p, content) => { indexed.push([p, content]) } },
      activityService: { record: async (_v, e) => { activity.push(e.path) } },
    }))
    const res = await app.request('/api/v1/vaults/v/versions/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'a.md', timestamp: '20260101T000000000' }),
    })
    expect(res.status).toBe(200)
    expect(indexed).toEqual([['a.md', '[[old-link]]']])
    expect(activity).toEqual(['a.md'])
  })
})
