import { describe, expect, it, vi } from 'vitest'
import type { IApiClient } from '../../../api/index'
import { VaultAdapterShim } from './vault-adapter-shim'

function createAdapter(fetchEntry: IApiClient['fetchEntry']): VaultAdapterShim {
  const apiClient = { fetchEntry } as unknown as IApiClient
  return new VaultAdapterShim('v1', apiClient, () => ({ name: '', path: '', type: 'directory', children: [] }))
}

describe('VaultAdapterShim entry request failures', () => {
  it('turns the API client\'s plain error object into an Error with readable text (exists)', async () => {
    const failure = { code: 'PATH_TRAVERSAL', message: 'Path traversal detected: .x/y' }
    const adapter = createAdapter(vi.fn().mockRejectedValue(failure))
    const error = await adapter.exists('.x/y').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(String(error)).not.toContain('[object Object]')
    expect((error as Error).message).toContain('Path traversal detected: .x/y')
    expect((error as Error).cause).toBe(failure)
  })

  it('does the same for list', async () => {
    const adapter = createAdapter(vi.fn().mockRejectedValue({ code: 'INTERNAL_ERROR', message: 'boom' }))
    await expect(adapter.list('.x')).rejects.toThrow(/adapter\.list failed for "\.x": boom/)
  })

  it('treats a git directory the server reports as absent as absent', async () => {
    const adapter = createAdapter(vi.fn().mockResolvedValue({ exists: false }))
    expect(await adapter.exists('.git/HEAD')).toBe(false)
  })
})
