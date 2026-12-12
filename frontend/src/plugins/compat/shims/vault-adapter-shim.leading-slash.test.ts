import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim, toVaultPath } from './vault-adapter-shim'

describe('toVaultPath', () => {
  it('strips leading slashes and ./', () => {
    expect(toVaultPath('/a.json')).toBe('a.json')
    expect(toVaultPath('//a/b.json')).toBe('a/b.json')
    expect(toVaultPath('./a.json')).toBe('a.json')
    expect(toVaultPath('/')).toBe('')
    expect(toVaultPath('a/b.json')).toBe('a/b.json')
    expect(toVaultPath('../x')).toBe('../x')
  })
})

describe('VaultAdapterShim leading slash', () => {
  it('writes "/markdown-states.json" relative to the vault root', async () => {
    const saveFile = vi.fn(async () => ({}))
    const apiClient = { saveFile } as unknown as IApiClient
    const adapter = new VaultAdapterShim('v1', apiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
    await adapter.write('/markdown-states.json', '{}')
    expect(saveFile).toHaveBeenCalledWith('v1', 'markdown-states.json', '{}')
  })
})
