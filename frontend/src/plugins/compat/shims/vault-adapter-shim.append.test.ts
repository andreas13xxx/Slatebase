import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

// Regression: Smart Connections appends to `.smart-env/**/*.ajson`; `append` used to be a warned no-op.
describe('VaultAdapterShim.append', () => {
  function setup(initial: Record<string, string>) {
    const files = new Map(Object.entries(initial))
    const fetchFileContent = vi.fn(async (_v: string, path: string) => {
      const content = files.get(path)
      if (content === undefined) throw new Error('404')
      return { path, content }
    })
    const saveFile = vi.fn(async (_v: string, path: string, content: string) => {
      files.set(path, content)
      return {}
    })
    const fetchEntry = vi.fn(async (_v: string, path: string) =>
      files.has(path) ? { exists: true, type: 'file', size: 0, mtime: 1, ctime: 1 } : { exists: false })
    const apiClient = { fetchFileContent, fetchEntry, saveFile } as unknown as IApiClient
    const instance = new VaultAdapterShim('v1', apiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
    return { adapter: VaultAdapterShim.wrapWithProxy(instance), files, fetchFileContent }
  }

  it('adds to existing content', async () => {
    const { adapter, files } = setup({ '.a/x.ajson': 'one\n' })
    await adapter.append('.a/x.ajson', 'two\n')
    expect(files.get('.a/x.ajson')).toBe('one\ntwo\n')
  })

  it('creates a missing file', async () => {
    const { adapter, files } = setup({})
    await adapter.append('.a/new.ajson', 'x')
    expect(files.get('.a/new.ajson')).toBe('x')
  })

  it('keeps concurrent appends', async () => {
    const { adapter, files } = setup({ '.a/y.ajson': '' })
    await Promise.all([adapter.append('.a/y.ajson', 'a'), adapter.append('.a/y.ajson', 'b'), adapter.append('.a/y.ajson', 'c')])
    expect(files.get('.a/y.ajson')).toBe('abc')
  })

  it('does not overwrite when the read fails but the file exists', async () => {
    const { adapter, files, fetchFileContent } = setup({ '.a/z.ajson': 'keep' })
    fetchFileContent.mockRejectedValueOnce(new Error('EPERM'))
    await expect(adapter.append('.a/z.ajson', 'more')).rejects.toThrow('adapter.append failed')
    expect(files.get('.a/z.ajson')).toBe('keep')
  })
})

describe('VaultAdapterShim binary writes', () => {
  function setupBinary() {
    const saveFile = vi.fn(async () => ({}))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([1, 2]).buffer, { status: 200 })))
    const apiClient = {
      fetchFileContent: vi.fn(async (_v: string, path: string) => ({ path, content: 'x' })),
      fetchEntry: vi.fn(async () => ({ exists: true, type: 'file', size: 1, mtime: 1, ctime: 1 })),
      saveFile,
    } as unknown as IApiClient
    const adapter = VaultAdapterShim.wrapWithProxy(
      new VaultAdapterShim('v1', apiClient, () => ({ name: '', path: '', type: 'directory', children: [] })),
    )
    return { adapter, saveFile }
  }

  // Regression: the upload endpoint never overwrites ("mf_ccarbz-1" ... "-5" piled up next to the real file).
  it('writeBinary replaces the file through the save endpoint as base64', async () => {
    const { adapter, saveFile } = setupBinary()
    await adapter.writeBinary('.a/b.bin', new Uint8Array([1, 2, 3]).buffer)
    vi.unstubAllGlobals()
    expect(saveFile).toHaveBeenCalledWith('v1', '.a/b.bin', 'AQID', undefined, { encoding: 'base64' })
  })

  it('writeBinary survives a buffer larger than one slice', async () => {
    const { adapter, saveFile } = setupBinary()
    const big = new Uint8Array(100_000).fill(7)
    await adapter.writeBinary('.a/big.bin', big.buffer)
    vi.unstubAllGlobals()
    const sent = (saveFile.mock.calls[0] as unknown as [string, string, string])[2]
    expect(Array.from(Buffer.from(sent, 'base64')).every((b) => b === 7)).toBe(true)
    expect(Buffer.from(sent, 'base64').length).toBe(100_000)
  })

  it('appendBinary writes old bytes followed by the new ones', async () => {
    const { adapter, saveFile } = setupBinary()
    await adapter.appendBinary('.a/b.bin', new Uint8Array([3]).buffer)
    vi.unstubAllGlobals()
    expect(saveFile).toHaveBeenCalledWith('v1', '.a/b.bin', 'AQID', undefined, { encoding: 'base64' })
  })
})
