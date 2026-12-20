import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'
import { MetadataCacheShim } from './metadata-cache-shim'

// Obsidian's mobile/web adapter has no fs/path/fsPromises; plugins feature-detect on `undefined`.
describe('VaultAdapterShim node-only members', () => {
  it('returns undefined (not a truthy no-op) and still reports the gap', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const instance = new VaultAdapterShim('v1', {} as IApiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
    const adapter = VaultAdapterShim.wrapWithProxy(instance)
    expect(adapter.fsPromises).toBeUndefined()
    expect(adapter.fs).toBeUndefined()
    expect(adapter.path).toBeUndefined()
    expect(warn.mock.calls.some((c) => String(c[0]).includes('fsPromises'))).toBe(true)
    warn.mockRestore()
  })

  it('metadataCache.inProgressTaskCount is 0 when idle', () => {
    const cache = MetadataCacheShim.wrapWithProxy(new MetadataCacheShim({ name: '', path: '', type: 'directory', children: [] }))
    expect(cache.inProgressTaskCount).toBe(0)
  })
})
