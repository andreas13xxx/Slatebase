import { describe, it, expect, vi } from 'vitest'
import { TimelineOwnerData } from './owner-data.js'
import type { ILogger } from '../logger/index.js'

function setup(cleared = 0) {
  const config = { clearVault: vi.fn(async () => cleared), removeOwner: vi.fn(async () => {}) }
  const secrets = { deleteAll: vi.fn(async () => {}) }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn> }
  return { data: new TimelineOwnerData(config as never, secrets as never, logger), config, secrets, logger }
}

describe('TimelineOwnerData', () => {
  it('takes the target vault away and says so', async () => {
    const { data, config, logger } = setup(2)
    await data.onVaultDeleted('v1')
    expect(config.clearVault).toHaveBeenCalledWith('v1')
    expect(logger.warn).toHaveBeenCalled()
  })

  it('stays quiet when nobody used the vault', async () => {
    const { data, logger } = setup(0)
    await data.onVaultDeleted('v1')
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('removes settings and the Google key of a deleted user', async () => {
    const { data, config, secrets } = setup()
    await data.onUserDeleted('u1')
    expect(config.removeOwner).toHaveBeenCalledWith('u1')
    expect(secrets.deleteAll).toHaveBeenCalledWith('u1', 'timeline')
  })
})
