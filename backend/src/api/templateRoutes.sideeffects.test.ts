import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { createTemplateRoutes } from './templateRoutes.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { ITemplateService } from '../template/index.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('create from template side effects', () => {
  it('indexes the new note, records it and survives a failing notification', async () => {
    const indexed: string[] = []
    const activity: string[] = []
    const app = new Hono()
    app.use('*', async (c, next) => { c.set('session' as never, { userId: 'u', username: 'n', role: 'user', sessionId: 's' } as never); return next() })
    app.route('/api/v1', createTemplateRoutes({
      templateService: { listTemplates: async () => [], createFromTemplate: async () => ({ path: 'N.md', content: '# N' }) } as unknown as ITemplateService,
      accessControl: { getUsersWithAccess: async () => { throw new Error('boom') } } as unknown as IVaultAccessControl,
      vaultRegistry: { findById: () => ({ id: 'v' }) } as unknown as IVaultRegistry,
      eventBus: { publish: () => {} } as unknown as IEventBus,
      logger,
      linkIndexHook: { onFileSaved: (_v, p) => { indexed.push(p) } },
      activityService: { record: async (_v, e) => { activity.push(e.type) } },
    }))
    const res = await app.request('/api/v1/vaults/v/templates/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ templateName: 't', targetDir: '', fileName: 'N' }),
    })
    expect(res.status).toBe(201)
    expect(indexed).toEqual(['N.md'])
    expect(activity).toEqual(['note.created'])
  })
})
