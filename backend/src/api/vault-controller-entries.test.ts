// VaultController — GET /vaults/:vaultId/entries and `If-None-Match: *` on PUT /files

import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { VaultController } from './index.js'
import { FileConflictError } from '../business/index.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'

function createApp(overrides: Partial<IVaultService>) {
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const vaultService = {
    getEntry: vi.fn().mockResolvedValue({ exists: false }),
    saveFile: vi.fn().mockResolvedValue({ path: 'a.md', name: 'a.md', size: 1, etag: 'e', created: true }),
    ...overrides,
  } as unknown as IVaultService
  const accessControl = { checkReadAccess: vi.fn(), checkWriteAccess: vi.fn() } as unknown as IVaultAccessControl
  const controller = new VaultController(vaultService, logger, undefined, undefined, accessControl)
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('session' as never, { userId: 'u', username: 'u', role: 'user' } as never)
    await next()
  })
  app.get('/vaults/:vaultId/entries', (c) => controller.getEntry(c))
  app.put('/vaults/:vaultId/files', (c) => controller.saveFile(c))
  return { app, vaultService }
}

describe('GET /vaults/:vaultId/entries', () => {
  it('returns the entry, passing the path through (empty path = root)', async () => {
    const entry = { exists: true, type: 'folder', size: 0, mtime: 1, ctime: 1, children: [] }
    const { app, vaultService } = createApp({ getEntry: vi.fn().mockResolvedValue(entry) })
    const res = await app.request('/vaults/v1/entries?path=')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(entry)
    expect(vaultService.getEntry).toHaveBeenCalledWith('v1', '')
  })

  it('answers 400 without the path parameter', async () => {
    const { app } = createApp({})
    const res = await app.request('/vaults/v1/entries')
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
  })
})

describe('PUT /vaults/:vaultId/files with If-None-Match', () => {
  const put = (app: Hono, headers: Record<string, string>) =>
    app.request('/vaults/v1/files', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ path: 'a.md', content: 'x' }),
    })

  it('passes createOnly to the service for If-None-Match: *', async () => {
    const { app, vaultService } = createApp({})
    expect((await put(app, { 'If-None-Match': '*' })).status).toBe(200)
    expect(vaultService.saveFile).toHaveBeenCalledWith('v1', 'a.md', 'x', undefined, undefined, true, undefined)
  })

  it('passes a modification time to the service', async () => {
    const { app, vaultService } = createApp({})
    const res = await app.request('/vaults/v1/files', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'a.md', content: 'x', mtime: 1600000000000 }),
    })
    expect(res.status).toBe(200)
    expect(vaultService.saveFile).toHaveBeenCalledWith('v1', 'a.md', 'x', undefined, undefined, false, 1600000000000)
  })

  it.each(['soon', -1, null])('refuses an invalid mtime (%s)', async (mtime) => {
    const { app } = createApp({})
    const res = await app.request('/vaults/v1/files', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'a.md', content: 'x', mtime }),
    })
    expect(res.status).toBe(400)
  })

  it('answers 409 when the file exists', async () => {
    const { app } = createApp({ saveFile: vi.fn().mockRejectedValue(new FileConflictError('a.md')) })
    const res = await put(app, { 'If-None-Match': '*' })
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ code: 'CONFLICT' })
  })

  it('refuses If-Match together with If-None-Match', async () => {
    const { app } = createApp({})
    expect((await put(app, { 'If-None-Match': '*', 'If-Match': 'abc' })).status).toBe(400)
  })
})
