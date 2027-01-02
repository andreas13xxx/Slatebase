import { describe, it, expect, vi } from 'vitest'
import { createGracefulShutdown, settleAll } from './lifecycle.js'
import type { ILogger } from './logger/index.js'

const logger = (): ILogger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) as unknown as ILogger

describe('settleAll', () => {
  it('runs every task even when the first one fails, then rethrows', async () => {
    const second = vi.fn().mockResolvedValue(undefined)
    await expect(settleAll([() => Promise.reject(new Error('boom')), second])).rejects.toThrow('boom')
    expect(second).toHaveBeenCalledOnce()
  })
})

describe('createGracefulShutdown', () => {
  it('runs the later steps and closes the server when a step throws', async () => {
    const after = vi.fn()
    const exit = vi.fn()
    const log = logger()
    const shutdown = createGracefulShutdown({
      logger: log,
      exit,
      steps: [{ name: 'a', run: () => { throw new Error('sync failure') } }, { name: 'b', run: after }],
      closeServer: (done) => done(),
    })
    await shutdown('SIGTERM')
    expect(after).toHaveBeenCalledOnce()
    expect(exit).toHaveBeenCalledWith(0)
    expect(log.warn).toHaveBeenCalledWith('Shutdown step "a" failed', { error: 'sync failure' })
  })

  it('ignores a second call while the first one is running', async () => {
    const step = vi.fn()
    const shutdown = createGracefulShutdown({ logger: logger(), exit: vi.fn(), steps: [{ name: 's', run: step }], closeServer: (done) => done() })
    await Promise.all([shutdown('SIGTERM'), shutdown('uncaughtException', 1)])
    expect(step).toHaveBeenCalledOnce()
  })

  it('forces the exit when the server never finishes closing', async () => {
    vi.useFakeTimers()
    try {
      const exit = vi.fn()
      const shutdown = createGracefulShutdown({ logger: logger(), exit, steps: [], closeServer: () => undefined, forceAfterMs: 1000 })
      await shutdown('SIGTERM')
      expect(exit).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1000)
      expect(exit).toHaveBeenCalledWith(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('exits when closeServer throws', async () => {
    const exit = vi.fn()
    const shutdown = createGracefulShutdown({ logger: logger(), exit, steps: [], closeServer: () => { throw new Error('not running') } })
    await shutdown('SIGINT', 1)
    expect(exit).toHaveBeenCalledWith(1)
  })
})
