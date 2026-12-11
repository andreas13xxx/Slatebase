// VaultController — PUT /files with `encoding: 'base64'` overwrites binary files.
//
// The upload endpoint never overwrites (it adds " (1)"), so Obsidian plugins that rewrite a binary file
// (Smart Connections' vector store) piled up copies. The save endpoint writes atomically over the target.

import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { VaultController } from './index.js'
import type { LinkIndexHook } from './index.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IEventBus } from '../realtime/types.js'

function buildApp() {
  const saveFile = vi.fn().mockResolvedValue({ path: 'a.bin', name: 'a.bin', size: 3, etag: 'e', created: false })
  const vaultService = { saveFile } as unknown as IVaultService
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const accessControl = { getUsersWithAccess: vi.fn().mockResolvedValue([]) } as unknown as IVaultAccessControl
  const controller = new VaultController(vaultService, logger, undefined, undefined, accessControl)
  const hook = { onFileSaved: vi.fn(), onFileDeleted: vi.fn(), onFileRenamed: vi.fn(), migrateLinks: vi.fn() } as unknown as LinkIndexHook
  controller.setLinkIndexHook(hook)
  controller.setEventBus({ publish: vi.fn(), subscribe: vi.fn() } as unknown as IEventBus)
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('session' as never, { userId: 'u1', username: 'alice', role: 'user' } as never)
    await next()
  })
  app.put('/vaults/:vaultId/files', (c) => controller.saveFile(c))
  return { app, saveFile, hook }
}

function put(app: Hono, body: unknown) {
  return app.request('/vaults/v1/files', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('VaultController.saveFile — base64', () => {
  it('writes the decoded bytes', async () => {
    const { app, saveFile } = buildApp()
    const res = await put(app, { path: 'a.bin', content: Buffer.from([1, 2, 3]).toString('base64'), encoding: 'base64' })
    expect(res.status).toBe(200)
    const written = saveFile.mock.calls[0]?.[2] as Buffer
    expect(Buffer.isBuffer(written)).toBe(true)
    expect(Array.from(written)).toEqual([1, 2, 3])
  })

  it('does not feed a binary .md file to the link index', async () => {
    const { app, hook } = buildApp()
    await put(app, { path: 'a.md', content: 'AQID', encoding: 'base64' })
    expect(hook.onFileSaved).not.toHaveBeenCalled()
  })

  it('rejects an unknown encoding', async () => {
    const { app, saveFile } = buildApp()
    const res = await put(app, { path: 'a.bin', content: 'x', encoding: 'hex' })
    expect(res.status).toBe(400)
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('rejects content that is not base64', async () => {
    const { app, saveFile } = buildApp()
    const res = await put(app, { path: 'a.bin', content: 'not base64!', encoding: 'base64' })
    expect(res.status).toBe(400)
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('keeps text saves unchanged', async () => {
    const { app, saveFile } = buildApp()
    await put(app, { path: 'a.md', content: 'hello' })
    expect(saveFile.mock.calls[0]?.[2]).toBe('hello')
  })
})
