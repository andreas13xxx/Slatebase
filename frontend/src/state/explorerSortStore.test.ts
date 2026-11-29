import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { IApiClient } from '../api'
import {
  _reset,
  getExplorerSortOrder,
  initialize,
  setActiveVault,
  setExplorerSortOrder,
} from './explorerSortStore'

function client(initial: Record<string, unknown>) {
  const getExplorerSortConfig = vi.fn().mockResolvedValue(initial)
  const patchExplorerSortConfig = vi.fn()
  initialize({ getExplorerSortConfig, patchExplorerSortConfig } as unknown as IApiClient)
  return { getExplorerSortConfig, patchExplorerSortConfig }
}

describe('explorerSortStore', () => {
  beforeEach(() => _reset())

  it('is alphabetical where the layout names no order', async () => {
    client({})
    await setActiveVault('v1')
    expect(getExplorerSortOrder()).toBe('alphabetical')
  })

  it('takes the order the vault stores', async () => {
    client({ sortOrder: 'byModifiedTime' })
    await setActiveVault('v1')
    expect(getExplorerSortOrder()).toBe('byModifiedTime')
  })

  it('shows alphabetical for an order of a plugin it does not know', async () => {
    client({ sortOrder: 'custom' })
    await setActiveVault('v1')
    expect(getExplorerSortOrder()).toBe('alphabetical')
  })

  it('applies a change at once and keeps what the server answers', async () => {
    const { patchExplorerSortConfig } = client({})
    patchExplorerSortConfig.mockResolvedValue({ sortOrder: 'byCreatedTime' })
    await setActiveVault('v1')

    const pending = setExplorerSortOrder('byCreatedTime')
    expect(getExplorerSortOrder()).toBe('byCreatedTime')
    await pending

    expect(patchExplorerSortConfig).toHaveBeenCalledWith('v1', { sortOrder: 'byCreatedTime' })
    expect(getExplorerSortOrder()).toBe('byCreatedTime')
  })

  it('rolls back and rejects when the server refuses', async () => {
    const { patchExplorerSortConfig } = client({ sortOrder: 'byModifiedTime' })
    patchExplorerSortConfig.mockRejectedValue(new Error('forbidden'))
    await setActiveVault('v1')

    await expect(setExplorerSortOrder('alphabeticalReverse')).rejects.toThrow('forbidden')
    expect(getExplorerSortOrder()).toBe('byModifiedTime')
  })

  it('falls back to the default when the vault changes', async () => {
    const { getExplorerSortConfig } = client({ sortOrder: 'byModifiedTime' })
    await setActiveVault('v1')
    getExplorerSortConfig.mockResolvedValue({})
    await setActiveVault('v2')
    expect(getExplorerSortOrder()).toBe('alphabetical')
  })

  it('refuses to change the order without an active vault', async () => {
    client({})
    await expect(setExplorerSortOrder('byModifiedTime')).rejects.toThrow()
  })
})
