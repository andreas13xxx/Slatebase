import { describe, it, expect, vi } from 'vitest'
import { MailImportOwnerData } from './owner-data.js'
import type { ILogger } from '../logger/index.js'

function setup(disabled = 0) {
  const calls: string[] = []
  const configStore = {
    disableForVault: vi.fn(async () => disabled),
    removeAllForOwner: vi.fn(async () => [{ id: 'c1' }, { id: 'c2' }]),
  }
  const statusStore = { clearOwner: vi.fn(async (o: string) => { calls.push(`status:${o}`) }) }
  const importedStore = { clear: vi.fn(async (o: string, c: string) => { calls.push(`imported:${o}:${c}`) }) }
  const oauthProviders = { deleteAllForOwner: vi.fn(async (o: string) => { calls.push(`oauth:${o}`) }) }
  const secretStore = { deleteAll: vi.fn(async (o: string, m: string) => { calls.push(`secrets:${o}:${m}`) }) }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn> }
  const data = new MailImportOwnerData(configStore as never, statusStore as never, importedStore as never, oauthProviders as never, secretStore as never, logger)
  return { data, configStore, calls, logger }
}

describe('MailImportOwnerData', () => {
  it('switches off the accounts of a deleted vault and says so', async () => {
    const { data, configStore, logger } = setup(2)
    await data.onVaultDeleted('v1')
    expect(configStore.disableForVault).toHaveBeenCalledWith('v1')
    expect(logger.warn).toHaveBeenCalled()
  })

  it('stays quiet when no account targeted the deleted vault', async () => {
    const { data, logger } = setup(0)
    await data.onVaultDeleted('v1')
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('removes everything of a deleted user', async () => {
    const { data, configStore, calls } = setup()
    await data.onUserDeleted('u1')
    expect(configStore.removeAllForOwner).toHaveBeenCalledWith('u1')
    expect(calls).toEqual(['imported:u1:c1', 'imported:u1:c2', 'status:u1', 'secrets:u1:mail-import', 'oauth:u1'])
  })
})
