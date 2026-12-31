import type { ILogger } from '../logger/index.js'
import type { PresenceService } from './presence-service.js'
import type { IEventBus } from './types.js'

/**
 * Tells the people who share a conversation with `userId` that they went online or offline.
 * Everyone else must not learn it, so there is no broadcast; without observers nothing is sent.
 * Fire and forget: a failure is logged, never thrown into the connection code.
 */
export function publishPresenceChange(
  presence: Pick<PresenceService, 'getObservers'>,
  eventBus: Pick<IEventBus, 'publish'>,
  logger: ILogger,
  userId: string,
  status: 'online' | 'offline',
): Promise<void> {
  return presence.getObservers(userId).then((observerIds) => {
    if (observerIds.length === 0) return
    eventBus.publish({
      type: 'presence:update',
      payload: { userId, status },
      target: { kind: 'users', userIds: observerIds },
      excludeUserId: userId,
    })
  }).catch((error: unknown) => {
    logger.warn('Could not publish a presence change', { userId, error: error instanceof Error ? error.message : String(error) })
  })
}
