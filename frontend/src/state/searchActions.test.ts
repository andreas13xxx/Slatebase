import { describe, it, expect, vi } from 'vitest'
import { performSearch, performMultiVaultSearch } from './searchActions'

const options = { query: 'x', caseSensitive: false, regex: false }
const response = { results: [], totalHits: 0, truncated: false }

describe('search abort signal', () => {
  it('performSearch passes the signal on and drops a result aborted in flight', async () => {
    const controller = new AbortController()
    const searchVault = vi.fn().mockImplementation(async () => {
      controller.abort()
      return response
    })
    const dispatch = vi.fn()

    await performSearch(dispatch, { searchVault, searchMultiVault: vi.fn() }, 'v1', options, controller.signal)

    expect(searchVault).toHaveBeenCalledWith('v1', expect.any(Object), controller.signal)
    expect(dispatch.mock.calls.map((c) => c[0].type)).not.toContain('SEARCH_SUCCESS')
  })

  it('performMultiVaultSearch passes the signal on and drops a result aborted in flight', async () => {
    const controller = new AbortController()
    const searchMultiVault = vi.fn().mockImplementation(async () => {
      controller.abort()
      return response
    })
    const dispatch = vi.fn()

    await performMultiVaultSearch(dispatch, { searchVault: vi.fn(), searchMultiVault }, { ...options, vaultIds: ['v1'] }, controller.signal)

    expect(searchMultiVault).toHaveBeenCalledWith(expect.any(Object), controller.signal)
    expect(dispatch.mock.calls.map((c) => c[0].type)).not.toContain('SEARCH_SUCCESS')
  })

  it('does not dispatch SEARCH_ERROR when the aborted request rejects with AbortError', async () => {
    const controller = new AbortController()
    const searchVault = vi.fn().mockImplementation(async () => {
      controller.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    const searchMultiVault = vi.fn().mockImplementation(async () => {
      throw new DOMException('aborted', 'AbortError')
    })
    const dispatch = vi.fn()
    const client = { searchVault, searchMultiVault }

    await performSearch(dispatch, client, 'v1', options, controller.signal)
    await performMultiVaultSearch(dispatch, client, options, controller.signal)

    expect(dispatch.mock.calls.map((c) => c[0].type)).not.toContain('SEARCH_ERROR')
  })
})
