import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

// Regression: Iconize calls `mkdir('.obsidian/icons')` and then `list()` on it; mkdir used to be a local-only no-op.
describe('VaultAdapterShim.mkdir', () => {
  function setup(existing: string[] = []) {
    const dirs = new Set(existing)
    const saveFile = vi.fn(async (_v: string, path: string) => {
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
      return {}
    })
    const deleteContent = vi.fn(async () => undefined)
    const fetchEntry = vi.fn(async (_v: string, path: string) =>
      dirs.has(path) ? { exists: true, type: 'folder', children: [] } : { exists: false })
    const apiClient = { saveFile, deleteContent, fetchEntry } as unknown as IApiClient
    const instance = new VaultAdapterShim('v1', apiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
    return { adapter: VaultAdapterShim.wrapWithProxy(instance), saveFile, deleteContent }
  }

  it('makes an empty folder that list() then finds on the server', async () => {
    const { adapter, saveFile, deleteContent } = setup()
    await adapter.mkdir('.obsidian/icons')
    expect(saveFile).toHaveBeenCalledWith('v1', '.obsidian/icons/.slatebase-mkdir-placeholder', '')
    expect(deleteContent).toHaveBeenCalledWith('v1', '.obsidian/icons/.slatebase-mkdir-placeholder')
    expect(await adapter.list('.obsidian/icons')).toEqual({ files: [], folders: [] })
    expect(await adapter.exists('.obsidian/icons')).toBe(true)
  })

  it('leaves an existing folder alone', async () => {
    const { adapter, saveFile } = setup(['.obsidian/icons'])
    await adapter.mkdir('.obsidian/icons')
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('reports a failure instead of pretending the folder exists', async () => {
    const { adapter, saveFile } = setup()
    saveFile.mockRejectedValueOnce(new Error('403'))
    await expect(adapter.mkdir('x/y')).rejects.toThrow(/adapter\.mkdir failed for "x\/y"/)
  })
})
