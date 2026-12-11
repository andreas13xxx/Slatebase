import { describe, expect, it, vi } from 'vitest'
import { beginPluginOnload, deferUntilOnloadReturns, endPluginOnload } from './layout-ready-queue'

describe('layout-ready-queue', () => {
  it('does not hold callbacks outside onload', () => {
    expect(deferUntilOnloadReturns(vi.fn())).toBe(false)
  })

  it('runs held callbacks in order when the outermost onload ends', () => {
    const order: number[] = []
    beginPluginOnload()
    beginPluginOnload()
    expect(deferUntilOnloadReturns(() => order.push(1))).toBe(true)
    expect(deferUntilOnloadReturns(() => order.push(2))).toBe(true)
    endPluginOnload()
    expect(order).toEqual([])
    endPluginOnload()
    expect(order).toEqual([1, 2])
  })

  it('drops held callbacks when onload failed', () => {
    const run = vi.fn()
    beginPluginOnload()
    deferUntilOnloadReturns(run)
    endPluginOnload(true)
    expect(run).not.toHaveBeenCalled()
    expect(deferUntilOnloadReturns(vi.fn())).toBe(false)
  })
})
