import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Hono } from 'hono'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CommandPaletteConfigService, MAX_PINNED_COMMANDS } from '../obsidian-config/command-palette-config.js'
import { createCommandPaletteConfigRoutes } from './commandPaletteConfigRoutes.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as import('../logger/index.js').ILogger

describe('command-palette-config routes', () => {
  let vaultPath: string
  let app: Hono
  const publish = vi.fn()
  const file = () => join(vaultPath, '.obsidian', 'command-palette.json')

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'command-palette-config-routes-'))
    const vaultRegistry = { findById: (id: string) => (id === 'v1' ? { storagePath: vaultPath } : undefined) } as unknown as IVaultRegistry
    const accessControl = { getUsersWithAccess: async () => ['u1', 'u2'] } as unknown as IVaultAccessControl
    app = new Hono()
    app.use('*', async (c, next) => {
      c.set('session' as never, { userId: 'u1', username: 'alice' } as never)
      await next()
    })
    app.route('/vaults/:vaultId/command-palette-config', createCommandPaletteConfigRoutes({
      commandPaletteConfigService: new CommandPaletteConfigService(),
      accessControl,
      vaultRegistry,
      eventBus: { publish } as unknown as IEventBus,
      logger,
    }))
    publish.mockClear()
  })
  afterEach(async () => { await rm(vaultPath, { recursive: true, force: true }) })

  const patch = (body: unknown) =>
    app.request('/vaults/v1/command-palette-config', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it('answers an empty config for a vault without command-palette.json', async () => {
    const res = await app.request('/vaults/v1/command-palette-config')
    expect(await res.json()).toEqual({ config: {} })
  })

  it('replaces the pinned list, keeps other keys, and tells the other users', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    await writeFile(file(), JSON.stringify({ pinned: ['a'], other: 1 }))

    const res = await patch({ pinned: ['editor:toggle-bold', 'app:open-settings'] })

    expect(res.status).toBe(200)
    const expected = { pinned: ['editor:toggle-bold', 'app:open-settings'], other: 1 }
    expect(await res.json()).toEqual({ config: expected })
    expect(JSON.parse(await readFile(file(), 'utf-8'))).toEqual(expected)
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ path: '.obsidian/command-palette.json', action: 'saved' }),
    }))
  })

  it('refuses bad bodies: wrong shape, duplicates, empty ids, extra keys, too many', async () => {
    const tooMany = { pinned: Array.from({ length: MAX_PINNED_COMMANDS + 1 }, (_, i) => `c${i}`) }
    for (const body of [{}, { pinned: 'a' }, { pinned: [1] }, { pinned: ['a', 'a'] }, { pinned: [''] }, { pinned: [' a'] }, { pinned: [], x: 1 }, tooMany]) {
      expect((await patch(body)).status).toBe(400)
    }
    expect(publish).not.toHaveBeenCalled()
  })

  it('answers 404 for an unknown vault', async () => {
    expect((await app.request('/vaults/nope/command-palette-config')).status).toBe(404)
  })
})
