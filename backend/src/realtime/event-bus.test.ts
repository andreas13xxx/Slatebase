import { describe, it, expect, vi } from 'vitest'
import { EventBus } from './event-bus.js'
import { EventReplayBuffer } from './event-replay-buffer.js'
import { RateLimiter } from './rate-limiter.js'
import type { ConnectionEntry, IConnectionManager } from './types.js'

const silentLogger = { debug() {}, info() {}, warn() {}, error() {} }

function setup(maxPerSecond = 10, userIds: string[] = ['a', 'b']) {
  const sent: Array<{ userId: string; type: string }> = []
  const connections = userIds.map((userId) => ({ userId, draining: false }) as ConnectionEntry)
  const connectionManager = {
    getAllConnections: () => connections,
    sendToUser: (userId: string, event: { type: string }) => sent.push({ userId, type: event.type }),
    broadcast: vi.fn(),
  } as unknown as IConnectionManager
  const replayBuffer = new EventReplayBuffer({ sweepIntervalMs: 1_000_000 })
  const rateLimiter = new RateLimiter({ maxPerSecond, cleanupIntervalMs: 1_000_000 })
  const bus = new EventBus({ connectionManager, replayBuffer, rateLimiter, logger: silentLogger })
  return { bus, sent, replayBuffer, connectionManager, destroy: () => { replayBuffer.destroy(); rateLimiter.destroy() } }
}

describe('EventBus broadcast', () => {
  it('applies the per-user rate limit to a broadcast (it used to reach limited users anyway)', () => {
    const { bus, sent, destroy } = setup(1)
    bus.publish({ type: 'presence:update', payload: {}, target: { kind: 'broadcast' } })
    bus.publish({ type: 'presence:update', payload: {}, target: { kind: 'broadcast' } })
    expect(sent.filter((s) => s.userId === 'a')).toHaveLength(1)
    destroy()
  })

  it('does not send a broadcast to the excluded user and still buffers it for the others', () => {
    const { bus, sent, replayBuffer, destroy } = setup()
    bus.publish({ type: 'presence:update', payload: {}, target: { kind: 'broadcast' }, excludeUserId: 'a' })
    expect(sent.map((s) => s.userId)).toEqual(['b'])
    expect(replayBuffer.getBufferSize('b')).toBe(1)
    expect(replayBuffer.getBufferSize('a')).toBe(0)
    destroy()
  })

  it('never drops server:shutdown or notification:toast for the rate limit', () => {
    const { bus, sent, destroy } = setup(1)
    for (let i = 0; i < 3; i++) {
      bus.publish({ type: 'notification:toast', payload: {}, target: { kind: 'broadcast' } })
      bus.publish({ type: 'server:shutdown', payload: {}, target: { kind: 'broadcast' } })
    }
    expect(sent.filter((s) => s.userId === 'a' && s.type === 'notification:toast')).toHaveLength(3)
    expect(sent.filter((s) => s.userId === 'a' && s.type === 'server:shutdown')).toHaveLength(3)
    destroy()
  })
})
