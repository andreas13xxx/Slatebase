import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createUploadRoutes } from './uploadRoutes.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

async function setup(opts: { failAccess?: boolean; maxFileSizeBytes?: number } = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'upl-fx-'))
  const entry = { id: 'vault-1', name: 'V', storagePath: dir, createdAt: '', ownerId: 'u' }
  const saved: string[] = []
  const activity: string[] = []
  const events: unknown[] = []
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('session' as never, { userId: 'u', username: 'n', role: 'user', sessionId: 's' } as never); return next() })
  app.route('/api/v1', createUploadRoutes({
    accessControl: { getUsersWithAccess: async () => { if (opts.failAccess) throw new Error('boom'); return ['u'] } } as unknown as IVaultAccessControl,
    vaultRegistry: { findById: () => entry } as unknown as IVaultRegistry,
    uploadConfig: { maxFileSizeBytes: opts.maxFileSizeBytes ?? 1_000_000, maxFilesPerDrop: 10, maxImagePasteSize: 1000 },
    eventBus: { publish: (e: unknown) => { events.push(e) } } as unknown as IEventBus,
    logger,
    linkIndexHook: { onFileSaved: (_v: string, p: string) => { saved.push(p) } },
    activityService: { record: async (_v: string, e: { path: string }) => { activity.push(e.path) } },
  }))
  return { app, dir, saved, activity, events }
}

function post(app: Hono, files: Array<[string, string]>) {
  const form = new FormData()
  for (const [name, content] of files) form.append('file', new File([content], name))
  return app.request('/api/v1/vaults/vault-1/upload', { method: 'POST', body: form })
}

describe('upload side effects', () => {
  it('indexes an uploaded note and records it in the timeline', async () => {
    const { app, dir, saved, activity } = await setup()
    try {
      const res = await post(app, [['a.md', '[[b]]'], ['pic.png', 'x']])
      expect(res.status).toBe(201)
      expect(saved).toEqual(['a.md'])
      expect(activity).toContain('a.md')
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })

  it('still answers 201 when the change notification fails', async () => {
    const { app, dir } = await setup({ failAccess: true })
    try {
      expect((await post(app, [['a.md', 'x']])).status).toBe(201)
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })

  it('writes nothing when a later file of the batch is too large', async () => {
    const { app, dir } = await setup({ maxFileSizeBytes: 10 })
    try {
      const res = await post(app, [['small.md', 'x'], ['big.md', 'x'.repeat(50)]])
      expect(res.status).toBe(413)
      expect(await fs.readdir(dir)).toEqual([])
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })

  it('does not overwrite a file that appears between listing and writing', async () => {
    const { app, dir } = await setup()
    try {
      const results = await Promise.all(Array.from({ length: 4 }, () => post(app, [['same.md', 'x']])))
      expect(results.every((r) => r.status === 201)).toBe(true)
      expect((await fs.readdir(dir)).sort()).toHaveLength(4)
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })
})
