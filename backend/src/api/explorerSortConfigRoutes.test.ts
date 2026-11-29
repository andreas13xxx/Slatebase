import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Hono } from 'hono'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ExplorerSortConfigService } from '../obsidian-config/explorer-sort-config.js'
import { createExplorerSortConfigRoutes } from './explorerSortConfigRoutes.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as import('../logger/index.js').ILogger

const explorerLeaf = (sortOrder: string) => ({
  id: 'leaf1',
  type: 'leaf',
  state: { type: 'file-explorer', state: { sortOrder, autoReveal: false }, icon: 'lucide-folder-closed', title: 'Dateiexplorer' },
})
const layout = (sortOrder: string) => ({
  main: { id: 'm', type: 'split', children: [] },
  left: { id: 'l', type: 'split', children: [{ id: 't', type: 'tabs', children: [explorerLeaf(sortOrder), { id: 's', type: 'leaf', state: { type: 'search', state: { sortOrder: 'alphabetical' } } }] }] },
  active: 'leaf1',
  lastOpenFiles: ['a.md'],
})

describe('explorer-sort-config routes', () => {
  let vaultPath: string
  let app: Hono
  const publish = vi.fn()
  const file = () => join(vaultPath, '.obsidian', 'workspace.json')

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'explorer-sort-routes-'))
    const vaultRegistry = { findById: (id: string) => (id === 'v1' ? { storagePath: vaultPath } : undefined) } as unknown as IVaultRegistry
    const accessControl = { getUsersWithAccess: async () => ['u1', 'u2'] } as unknown as IVaultAccessControl
    app = new Hono()
    app.use('*', async (c, next) => {
      c.set('session' as never, { userId: 'u1', username: 'alice' } as never)
      await next()
    })
    app.route('/vaults/:vaultId/explorer-sort-config', createExplorerSortConfigRoutes({
      explorerSortConfigService: new ExplorerSortConfigService(),
      accessControl,
      vaultRegistry,
      eventBus: { publish } as unknown as IEventBus,
      logger,
    }))
    publish.mockClear()
  })
  afterEach(async () => { await rm(vaultPath, { recursive: true, force: true }) })

  const patch = (body: unknown) =>
    app.request('/vaults/v1/explorer-sort-config', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it('answers an empty config for a vault without workspace.json', async () => {
    const res = await app.request('/vaults/v1/explorer-sort-config')
    expect(await res.json()).toEqual({ config: {} })
  })

  it('reads the order of the explorer leaf, not of the search leaf', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    await writeFile(file(), JSON.stringify(layout('byModifiedTime')))
    const res = await app.request('/vaults/v1/explorer-sort-config')
    expect(await res.json()).toEqual({ config: { sortOrder: 'byModifiedTime' } })
  })

  it('changes only the explorer order and keeps the rest of the layout', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    await writeFile(file(), JSON.stringify(layout('alphabetical')))

    const res = await patch({ sortOrder: 'byCreatedTimeReverse' })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ config: { sortOrder: 'byCreatedTimeReverse' } })
    const expected = layout('byCreatedTimeReverse')
    expect(JSON.parse(await readFile(file(), 'utf-8'))).toEqual(expected)
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({
      payload: expect.objectContaining({ path: '.obsidian/workspace.json', action: 'saved' }),
      excludeUserId: 'u1',
    }))
  })

  it('adds an explorer leaf to the left sidebar when the layout has none', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    await writeFile(file(), JSON.stringify({ main: { id: 'm', type: 'split', children: [] }, left: { id: 'l', type: 'split', children: [] }, active: 'x' }))

    const res = await patch({ sortOrder: 'byModifiedTime' })

    expect(await res.json()).toEqual({ config: { sortOrder: 'byModifiedTime' } })
    const written = JSON.parse(await readFile(file(), 'utf-8'))
    expect(written.main).toEqual({ id: 'm', type: 'split', children: [] })
    expect(written.active).toBe('x')
    expect(written.left.children).toHaveLength(1)
  })

  it('creates workspace.json with an explorer leaf when the file is missing', async () => {
    const res = await patch({ sortOrder: 'alphabeticalReverse' })
    expect(await res.json()).toEqual({ config: { sortOrder: 'alphabeticalReverse' } })
    expect(JSON.parse(await readFile(file(), 'utf-8')).left.children[0].children[0].state.type).toBe('file-explorer')
  })

  it('does not write when the order is already set', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    const original = JSON.stringify(layout('alphabetical'), null, 4)
    await writeFile(file(), original)
    await patch({ sortOrder: 'alphabetical' })
    expect(await readFile(file(), 'utf-8')).toBe(original)
  })

  it('refuses an unknown order', async () => {
    const res = await patch({ sortOrder: 'custom' })
    expect(res.status).toBe(400)
  })

  it('leaves a workspace.json that is not a JSON object untouched', async () => {
    await mkdir(join(vaultPath, '.obsidian'))
    await writeFile(file(), '<<<<<<< conflict')
    const res = await patch({ sortOrder: 'byModifiedTime' })
    expect(res.status).toBe(409)
    expect(await readFile(file(), 'utf-8')).toBe('<<<<<<< conflict')
  })
})
