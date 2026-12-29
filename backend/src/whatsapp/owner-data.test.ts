import { describe, it, expect, vi } from 'vitest'
import { WhatsAppOwnerData } from './owner-data.js'
import type { ILogger } from '../logger/index.js'

function setup(cleared = 0) {
  const config = { clearVault: vi.fn(async () => cleared), removeOwner: vi.fn(async () => {}) }
  const removeUser = vi.fn(async () => {})
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn> }
  return { data: new WhatsAppOwnerData(config as never, removeUser, logger), config, removeUser, logger }
}

describe('WhatsAppOwnerData', () => {
  it('takes the target vault away and says so, or stays quiet', async () => {
    const used = setup(1)
    await used.data.onVaultDeleted('v1')
    expect(used.config.clearVault).toHaveBeenCalledWith('v1')
    expect(used.logger.warn).toHaveBeenCalled()
    const unused = setup(0)
    await unused.data.onVaultDeleted('v1')
    expect(unused.logger.warn).not.toHaveBeenCalled()
  })

  it('unlinks and removes the settings of a deleted user', async () => {
    const { data, config, removeUser } = setup()
    await data.onUserDeleted('u1')
    expect(removeUser).toHaveBeenCalledWith('u1')
    expect(config.removeOwner).toHaveBeenCalledWith('u1')
  })
})
