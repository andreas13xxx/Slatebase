import { describe, it, expect, vi, afterEach } from 'vitest'
import type { IApiClient } from '../api'
import {
  disconnect,
  getPinnedCommands,
  initialize,
  setActiveVault,
  togglePinnedCommand,
} from './commandPaletteConfigStore'

function client(initial: Record<string, unknown>, patch?: IApiClient['patchCommandPaletteConfig']): IApiClient {
  return {
    getCommandPaletteConfig: vi.fn(async () => initial),
    patchCommandPaletteConfig: patch ?? vi.fn(async (_v: string, p: { pinned: string[] }) => ({ ...initial, pinned: p.pinned })),
  } as unknown as IApiClient
}

describe('commandPaletteConfigStore', () => {
  afterEach(() => disconnect())

  it('reads the pinned list of the active vault and ignores non-strings', async () => {
    initialize(client({ pinned: ['a', 3, 'b'] }))
    await setActiveVault('v1')
    expect(getPinnedCommands()).toEqual(['a', 'b'])
  })

  it('pins at the end and unpins', async () => {
    const api = client({ pinned: ['a'] })
    initialize(api)
    await setActiveVault('v1')
    await togglePinnedCommand('b')
    expect(getPinnedCommands()).toEqual(['a', 'b'])
    await togglePinnedCommand('a')
    expect(getPinnedCommands()).toEqual(['b'])
    expect(api.patchCommandPaletteConfig).toHaveBeenLastCalledWith('v1', { pinned: ['b'] })
  })

  it('puts the old list back when the server refuses', async () => {
    initialize(client({ pinned: ['a'] }, vi.fn(async () => { throw new Error('403') })))
    await setActiveVault('v1')
    await expect(togglePinnedCommand('b')).rejects.toThrow('403')
    expect(getPinnedCommands()).toEqual(['a'])
  })
})
