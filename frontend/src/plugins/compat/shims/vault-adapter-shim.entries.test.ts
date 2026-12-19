import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

// Regression: adapter.list()/stat()/exists() on folders below `.obsidian/` used to go through the file endpoint
// (HTTP 400 IS_A_DIRECTORY) or the dot-hiding directory tree, so Operon and Full Calendar saw empty or missing
// folders. writeExclusive was missing, so plugins that feature-detect it got a no-op that wrote nothing.
describe('VaultAdapterShim folders and writeExclusive', () => {
  function createAdapter(api: Partial<IApiClient>): VaultAdapterShim {
    const instance = new VaultAdapterShim('v1', api as IApiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
    return VaultAdapterShim.wrapWithProxy(instance)
  }

  describe('list', () => {
    it('returns files and folders of a hidden folder with vault-relative paths', async () => {
      const fetchEntry = vi.fn().mockResolvedValue({
        exists: true, type: 'folder', size: 0, mtime: 1, ctime: 1,
        children: [
          { name: 'main.js', path: '.obsidian/plugins/operon/main.js', type: 'file' },
          { name: 'sub', path: '.obsidian/plugins/operon/sub', type: 'folder' },
        ],
      })
      const adapter = createAdapter({ fetchEntry })
      expect(await adapter.list('.obsidian/plugins/operon/')).toEqual({
        files: ['.obsidian/plugins/operon/main.js'],
        folders: ['.obsidian/plugins/operon/sub'],
      })
      expect(fetchEntry).toHaveBeenCalledWith('v1', '.obsidian/plugins/operon')
    })

    it.each(['', '/', '.'])('lists the vault root for %j', async (path) => {
      const fetchEntry = vi.fn().mockResolvedValue({ exists: true, type: 'folder', size: 0, mtime: 1, ctime: 1, children: [] })
      await createAdapter({ fetchEntry }).list(path)
      expect(fetchEntry).toHaveBeenCalledWith('v1', '')
    })

    it('rejects with ENOENT for a missing folder, like Obsidian', async () => {
      const adapter = createAdapter({ fetchEntry: vi.fn().mockResolvedValue({ exists: false }) })
      await expect(adapter.list('nope')).rejects.toMatchObject({ code: 'ENOENT' })
    })

    it('rejects with ENOTDIR for a file', async () => {
      const adapter = createAdapter({ fetchEntry: vi.fn().mockResolvedValue({ exists: true, type: 'file', size: 1, mtime: 1, ctime: 1 }) })
      await expect(adapter.list('a.md')).rejects.toMatchObject({ code: 'ENOTDIR' })
    })

    it('passes a failed request on instead of answering with an empty list', async () => {
      const adapter = createAdapter({ fetchEntry: vi.fn().mockRejectedValue(new Error('boom')) })
      await expect(adapter.list('x')).rejects.toThrow('boom')
    })
  })

  describe('writeExclusive', () => {
    it('creates the file with createOnly and makes it visible to exists()', async () => {
      const saveFile = vi.fn().mockResolvedValue({})
      const adapter = createAdapter({ saveFile })
      await adapter.writeExclusive('lock.json', '{}')
      expect(saveFile).toHaveBeenCalledWith('v1', 'lock.json', '{}', undefined, { createOnly: true })
      expect(await adapter.exists('lock.json')).toBe(true)
    })

    it('rejects with EEXIST when the server reports the file exists, and leaves no overlay entry', async () => {
      const saveFile = vi.fn().mockRejectedValue({ code: 'CONFLICT', message: 'exists' })
      const adapter = createAdapter({ saveFile })
      await expect(adapter.writeExclusive('lock.json', '{}')).rejects.toMatchObject({ code: 'EEXIST' })
      expect(await adapter.exists('lock.json')).toBe(false)
    })

    it('passes any other failure on with its message', async () => {
      const adapter = createAdapter({ saveFile: vi.fn().mockRejectedValue({ code: 'STORAGE_ERROR', message: 'disk full' }) })
      await expect(adapter.writeExclusive('lock.json', '{}')).rejects.toThrow('disk full')
    })

    it('is a real method, not a gap-proxy no-op', () => {
      const adapter = createAdapter({})
      expect(Object.prototype.hasOwnProperty.call(VaultAdapterShim.prototype, 'writeExclusive')).toBe(true)
      expect(typeof adapter.writeExclusive).toBe('function')
    })
  })
})
