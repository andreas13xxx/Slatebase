import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

describe('VaultAdapterShim process / rmdir / trash', () => {
  function setup(initial: Record<string, string>, tree: unknown = { name: '', path: '', type: 'directory', children: [] }) {
    const files = new Map(Object.entries(initial))
    const fetchFileContent = vi.fn(async (_v: string, path: string) => {
      const content = files.get(path)
      if (content === undefined) throw new Error('404')
      return { path, content }
    })
    const saveFile = vi.fn(async (_v: string, path: string, content: string) => { files.set(path, content); return {} })
    const deleteContent = vi.fn(async () => ({}))
    const fetchEntry = vi.fn(async (_v: string, path: string) => {
      if (files.has(path)) return { exists: true, type: 'file', size: 1, mtime: 1, ctime: 1 }
      const prefix = `${path}/`
      const children = [...files.keys()].filter((f) => f.startsWith(prefix)).map((f) => ({ name: f.slice(prefix.length), path: f, type: 'file' }))
      return children.length > 0 ? { exists: true, type: 'folder', size: 0, mtime: 1, ctime: 1, children } : { exists: false }
    })
    const apiClient = { fetchFileContent, fetchEntry, saveFile, deleteContent } as unknown as IApiClient
    const instance = new VaultAdapterShim('v1', apiClient, () => tree as never)
    return { adapter: VaultAdapterShim.wrapWithProxy(instance), files, deleteContent }
  }

  it('process() rewrites the file and returns the new text', async () => {
    const { adapter, files } = setup({ 'a.md': 'one' })
    await expect(adapter.process('a.md', (d) => d + '+two')).resolves.toBe('one+two')
    expect(files.get('a.md')).toBe('one+two')
  })

  it('process() keeps concurrent read-modify-write cycles apart', async () => {
    const { adapter, files } = setup({ 'n.md': '' })
    await Promise.all([1, 2, 3].map(() => adapter.process('n.md', (d) => d + 'x')))
    expect(files.get('n.md')).toBe('xxx')
  })

  it('process() writes nothing when the callback throws', async () => {
    const { adapter, files } = setup({ 'a.md': 'keep' })
    await expect(adapter.process('a.md', () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(files.get('a.md')).toBe('keep')
  })

  it('trashSystem() answers false (no OS trash) and trashLocal() deletes through the vault trash', async () => {
    const { adapter, deleteContent } = setup({})
    await expect(adapter.trashSystem('a.md')).resolves.toBe(false)
    await adapter.trashLocal('a.md')
    expect(deleteContent).toHaveBeenCalledWith('v1', 'a.md')
  })

  it('rmdir() refuses a folder with content unless recursive', async () => {
    const tree = { name: '', path: '', type: 'directory', children: [{ name: 'd', path: 'd', type: 'directory', children: [{ name: 'f.md', path: 'd/f.md', type: 'file' }] }] }
    const { adapter, deleteContent } = setup({ 'd/f.md': 'x' }, tree)
    await expect(adapter.rmdir('d', false)).rejects.toThrow('not empty')
    expect(deleteContent).not.toHaveBeenCalled()
    await adapter.rmdir('d', true)
    expect(deleteContent).toHaveBeenCalledWith('v1', 'd')
  })

  it('reports path helpers that match the vault path', () => {
    const { adapter } = setup({})
    expect(adapter.getName()).toBe('v1')
    expect(adapter.getFullPath('/a/b.md')).toBe('a/b.md')
    expect(adapter.getFilePath('a/b.md')).toBe('a/b.md')
  })
})
