import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { IApiClient } from '../api'
import type { DirectoryTree } from '@slatebase/shared-contracts'
import {
  _reset,
  getExplorerSortOrder,
  initialize,
  offerExplorerSortChoiceToPlugins,
  resortExplorer,
  useExplorerSorter,
  setActiveVault,
  setExplorerSortHooks,
  setExplorerSortOrder,
  sortExplorerChildren,
} from './explorerSortStore'

const file = (name: string): DirectoryTree => ({ name, path: name, type: 'file' })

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

  describe('plugin sort hooks', () => {
    const entries = [file('b.md'), file('c.md'), file('a.md')]
    const names = (list: DirectoryTree[]): string[] => list.map((e) => e.name)

    it('sorts with the built-in order when no hook is installed', async () => {
      client({})
      await setActiveVault('v1')
      expect(names(sortExplorerChildren('v1', '', entries))).toEqual(['a.md', 'b.md', 'c.md'])
    })

    it('lets a hook reorder the open vault, handing it the folder path and the built-in order', async () => {
      client({})
      await setActiveVault('v1')
      const sortChildren = vi.fn((_: string, sorted: DirectoryTree[]) => [...sorted].reverse())
      setExplorerSortHooks({ sortChildren, chooseOrder: () => false })

      expect(names(sortExplorerChildren('v1', 'notes', entries))).toEqual(['c.md', 'b.md', 'a.md'])
      expect(sortChildren).toHaveBeenCalledWith('notes', expect.any(Array))
      expect(names(sortChildren.mock.calls[0]![1])).toEqual(['a.md', 'b.md', 'c.md'])
    })

    it('keeps the built-in order for a vault that is not the open one', async () => {
      client({})
      await setActiveVault('v1')
      const sortChildren = vi.fn((_: string, sorted: DirectoryTree[]) => [...sorted].reverse())
      setExplorerSortHooks({ sortChildren, chooseOrder: () => false })

      expect(names(sortExplorerChildren('v2', '', entries))).toEqual(['a.md', 'b.md', 'c.md'])
      expect(sortChildren).not.toHaveBeenCalled()
    })

    it('reports a hook that throws and keeps the built-in order', async () => {
      client({})
      await setActiveVault('v1')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setExplorerSortHooks({ sortChildren: () => { throw new Error('boom') }, chooseOrder: () => false })

      expect(names(sortExplorerChildren('v1', '', entries))).toEqual(['a.md', 'b.md', 'c.md'])
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
    })

    it('offers a chosen order to the plugin and reports whether it took it', async () => {
      expect(offerExplorerSortChoiceToPlugins('byModifiedTime')).toBe(false)

      const chooseOrder = vi.fn().mockReturnValue(true)
      setExplorerSortHooks({ sortChildren: (_, sorted) => sorted, chooseOrder })
      expect(offerExplorerSortChoiceToPlugins('byModifiedTime')).toBe(true)
      expect(chooseOrder).toHaveBeenCalledWith('byModifiedTime')
    })

    it('stores the order itself when the plugin hook throws', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setExplorerSortHooks({ sortChildren: (_, sorted) => sorted, chooseOrder: () => { throw new Error('boom') } })
      expect(offerExplorerSortChoiceToPlugins('byModifiedTime')).toBe(false)
      warn.mockRestore()
    })
  })

  describe('useExplorerSorter', () => {
    it('hands out a new sort function when a plugin hook is installed or a re-sort is requested', async () => {
      client({})
      await setActiveVault('v1')
      const { result } = renderHook(() => useExplorerSorter())
      const first = result.current

      act(() => resortExplorer())
      const second = result.current
      expect(second).not.toBe(first)

      act(() => setExplorerSortHooks({ sortChildren: (_, sorted) => [...sorted].reverse(), chooseOrder: () => false }))
      expect(result.current).not.toBe(second)
      expect(result.current('v1', '', [file('a.md'), file('b.md')]).map((e) => e.name)).toEqual(['b.md', 'a.md'])
    })
  })
})
