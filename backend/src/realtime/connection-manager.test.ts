import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { ServerResponse } from 'node:http'
import { ConnectionManager } from './connection-manager.js'

const logger = { debug() {}, info() {}, warn() {}, error() {} }

function fakeStream(): ServerResponse & { written: string[]; ended: boolean } {
  const emitter = new EventEmitter() as unknown as ServerResponse & { written: string[]; ended: boolean }
  emitter.written = []
  emitter.ended = false
  ;(emitter as unknown as { write: (d: string) => boolean }).write = (d) => { emitter.written.push(d); return true }
  ;(emitter as unknown as { end: () => void }).end = () => { emitter.ended = true }
  return emitter
}

describe('ConnectionManager', () => {
  it('removes the connection when its stream closes, so the user goes offline', () => {
    const manager = new ConnectionManager({}, logger)
    const onGone = vi.fn()
    manager.onUserDisconnected(onGone)
    const stream = fakeStream()
    manager.register('u1', stream)
    stream.emit('close')
    expect(manager.isConnected('u1')).toBe(false)
    expect(onGone).toHaveBeenCalledWith('u1')
  })

  it('removes a connection whose stream was already closed when it registered', async () => {
    const manager = new ConnectionManager({}, logger)
    const stream = fakeStream()
    ;(stream as unknown as { destroyed: boolean }).destroyed = true
    manager.register('u1', stream)
    await Promise.resolve()
    expect(manager.isConnected('u1')).toBe(false)
  })

  it('drops a destroyed stream on send instead of keeping it listed', () => {
    const manager = new ConnectionManager({}, logger)
    const stream = fakeStream()
    manager.register('u1', stream)
    ;(stream as unknown as { destroyed: boolean }).destroyed = true
    manager.sendToUser('u1', { type: 'chat:unread', id: '1', data: {}, timestamp: '' })
    expect(manager.isConnected('u1')).toBe(false)
  })

  it('closes the streams of a user the heartbeat check no longer accepts', async () => {
    vi.useFakeTimers()
    const manager = new ConnectionManager({ heartbeatInterval: 1000, isUserActive: async (id) => id !== 'gone' }, logger)
    const gone = fakeStream()
    const stays = fakeStream()
    manager.register('gone', gone)
    manager.register('stays', stays)
    manager.startHeartbeat()
    await vi.advanceTimersByTimeAsync(1100)
    expect(gone.ended).toBe(true)
    expect(gone.written.join('')).toContain('account-inactive')
    expect(manager.isConnected('gone')).toBe(false)
    expect(stays.ended).toBe(false)
    expect(manager.isConnected('stays')).toBe(true)
    await manager.shutdown()
    vi.useRealTimers()
  })

  it('keeps the stream when the activity check itself fails', async () => {
    vi.useFakeTimers()
    const manager = new ConnectionManager({ heartbeatInterval: 1000, isUserActive: async () => { throw new Error('disk') } }, logger)
    const stream = fakeStream()
    manager.register('u1', stream)
    manager.startHeartbeat()
    await vi.advanceTimersByTimeAsync(1100)
    expect(stream.ended).toBe(false)
    expect(manager.isConnected('u1')).toBe(true)
    await manager.shutdown()
    vi.useRealTimers()
  })

  it('does not start a second user check while one is still running', async () => {
    vi.useFakeTimers()
    let calls = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    const manager = new ConnectionManager({ heartbeatInterval: 1000, isUserActive: async () => { calls++; await gate; return true } }, logger)
    manager.register('u1', fakeStream())
    manager.startHeartbeat()
    await vi.advanceTimersByTimeAsync(3500)
    expect(calls).toBe(1)
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls).toBe(2)
    await manager.shutdown()
    vi.useRealTimers()
  })
})
