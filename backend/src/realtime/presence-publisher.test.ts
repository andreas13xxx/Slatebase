import { describe, it, expect, vi } from 'vitest'
import { publishPresenceChange } from './presence-publisher.js'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('publishPresenceChange', () => {
  it('sends only to the observers and never to the user', async () => {
    const publish = vi.fn()
    await publishPresenceChange({ getObservers: async () => ['b', 'c'] }, { publish }, logger, 'a', 'online')
    expect(publish).toHaveBeenCalledWith({
      type: 'presence:update',
      payload: { userId: 'a', status: 'online' },
      target: { kind: 'users', userIds: ['b', 'c'] },
      excludeUserId: 'a',
    })
  })

  it('sends nothing when nobody shares a conversation', async () => {
    const publish = vi.fn()
    await publishPresenceChange({ getObservers: async () => [] }, { publish }, logger, 'a', 'offline')
    expect(publish).not.toHaveBeenCalled()
  })

  it('logs instead of throwing when the lookup fails', async () => {
    const publish = vi.fn()
    await publishPresenceChange({ getObservers: async () => { throw new Error('disk') } }, { publish }, logger, 'a', 'online')
    expect(publish).not.toHaveBeenCalled()
    expect(logger.warn).toHaveBeenCalled()
  })
})
