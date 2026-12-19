import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

// Regression (G11): reading a file that does not exist yet (first-start data.json, caches, hash maps) sent a read
// request that answered 404, which the browser console prints as a network error. A path the shim can prove absent
// now fails with ENOENT (as in Obsidian) without that request; real read failures still reach the caller.
describe('VaultAdapterShim reads of missing files', () => {
  const tree = { name: '', path: '', type: 'directory' as const, children: [{ name: 'a.md', path: 'a.md', type: 'file' as const, size: 1 }] }

  function createAdapter(api: Partial<IApiClient>): VaultAdapterShim {
    return VaultAdapterShim.wrapWithProxy(new VaultAdapterShim('v1', api as IApiClient, () => tree))
  }

  it('rejects read() with ENOENT without requesting the file when the server reports it absent', async () => {
    const fetchFileContent = vi.fn()
    const fetchEntry = vi.fn().mockResolvedValue({ exists: false })
    const adapter = createAdapter({ fetchFileContent, fetchEntry })
    await expect(adapter.read('.obsidian/plugins/x/data.json')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(fetchFileContent).not.toHaveBeenCalled()
  })

  it('rejects readBinary() with ENOENT without a file request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const adapter = createAdapter({ fetchEntry: vi.fn().mockResolvedValue({ exists: false }) })
    await expect(adapter.readBinary('missing.png')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('reads a file the server confirms', async () => {
    const fetchFileContent = vi.fn().mockResolvedValue({ content: 'hi' })
    const fetchEntry = vi.fn().mockResolvedValue({ exists: true, type: 'file', size: 2, mtime: 1, ctime: 1 })
    const adapter = createAdapter({ fetchFileContent, fetchEntry })
    expect(await adapter.read('.obsidian/x.json')).toBe('hi')
  })

  it('reads a file known from the directory snapshot without probing', async () => {
    const fetchEntry = vi.fn()
    const fetchFileContent = vi.fn().mockResolvedValue({ content: 'note' })
    const adapter = createAdapter({ fetchFileContent, fetchEntry })
    expect(await adapter.read('a.md')).toBe('note')
    expect(fetchEntry).not.toHaveBeenCalled()
  })

  it('does not turn a failed probe into "absent"', async () => {
    const fetchFileContent = vi.fn()
    const adapter = createAdapter({ fetchFileContent, fetchEntry: vi.fn().mockRejectedValue(new Error('boom')) })
    await expect(adapter.read('.obsidian/x.json')).rejects.toThrow('boom')
    expect(fetchFileContent).not.toHaveBeenCalled()
  })

  it('still reads a file it wrote itself before the snapshot catches up', async () => {
    const fetchFileContent = vi.fn().mockResolvedValue({ content: 'v' })
    const adapter = createAdapter({ saveFile: vi.fn().mockResolvedValue(undefined), fetchFileContent, fetchEntry: vi.fn() })
    await adapter.write('new.md', 'v')
    expect(await adapter.read('new.md')).toBe('v')
  })
})
