// VaultController — path decoding, malformed JSON, and failures after the write already happened
import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { VaultController } from './index.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IEventBus } from '../realtime/types.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

function build(vaultService: Partial<IVaultService>, accessControl: Partial<IVaultAccessControl> = { getUsersWithAccess: vi.fn().mockResolvedValue([]) }) {
  const controller = new VaultController(vaultService as IVaultService, logger, undefined, undefined, accessControl as IVaultAccessControl)
  controller.setEventBus({ publish: vi.fn(), subscribe: vi.fn() } as unknown as IEventBus)
  const app = new Hono()
  app.use('*', async (c, next) => {
    c.set('session' as never, { userId: 'u1', username: 'alice', role: 'user' } as never)
    await next()
  })
  app.get('/vaults/:vaultId/files', (c) => controller.getFileContent(c))
  app.delete('/vaults/:vaultId/content', (c) => controller.deleteContent(c))
  app.put('/vaults/:vaultId/files', (c) => controller.saveFile(c))
  app.put('/vaults/:vaultId/move', (c) => controller.moveContent(c))
  app.put('/vaults/:vaultId/rename', (c) => controller.renameContent(c))
  app.post('/vaults', (c) => controller.createVault(c))
  return app
}

describe('VaultController path handling', () => {
  it('reads a file whose name contains a percent sign (the query is decoded once)', async () => {
    const getFileContent = vi.fn().mockResolvedValue({ path: '100%.md', content: '' })
    const res = await build({ getFileContent }).request(`/vaults/v1/files?path=${encodeURIComponent('100%.md')}`)
    expect(res.status).toBe(200)
    expect(getFileContent).toHaveBeenCalledWith('v1', '100%.md')
  })

  it('deletes exactly the named file, not the one its name decodes to', async () => {
    const deleteContent = vi.fn().mockResolvedValue(undefined)
    const res = await build({ deleteContent }).request(`/vaults/v1/content?path=${encodeURIComponent('a%20b.md')}`, { method: 'DELETE' })
    expect(res.status).toBe(204)
    expect(deleteContent).toHaveBeenCalledWith('v1', 'a%20b.md')
  })
})

describe('VaultController request bodies', () => {
  it.each([
    ['PUT', '/vaults/v1/files'],
    ['PUT', '/vaults/v1/move'],
    ['PUT', '/vaults/v1/rename'],
    ['POST', '/vaults'],
  ])('answers 400 with the reason for a body that is not JSON (%s %s)', async (method, path) => {
    const res = await build({}).request(path, { method, body: '{not json', headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON' })
  })
})

describe('VaultController after the write succeeded', () => {
  it('still answers 200 for a save when the change event cannot be published', async () => {
    const saveFile = vi.fn().mockResolvedValue({ path: 'a.md', name: 'a.md', size: 1, created: false })
    const accessControl = { getUsersWithAccess: vi.fn().mockRejectedValue(new Error('share registry unreadable')) }
    const res = await build({ saveFile }, accessControl).request('/vaults/v1/files', {
      method: 'PUT', body: JSON.stringify({ path: 'a.md', content: 'x' }), headers: { 'Content-Type': 'application/json' },
    })
    expect(res.status).toBe(200)
    expect(logger.warn).toHaveBeenCalledWith('Could not publish the vault change', expect.objectContaining({ vaultId: 'v1', action: 'saved' }))
  })
})
