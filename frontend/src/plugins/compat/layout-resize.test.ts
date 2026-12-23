import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { observeHostResize } from './layout-resize'

type Callback = (entries: Array<{ contentRect: { width: number; height: number } }>) => void

describe('observeHostResize', () => {
  let callbacks: Callback[]
  let disconnect: ReturnType<typeof vi.fn>
  let frames: Array<() => void>
  const flush = () => { const run = frames; frames = []; run.forEach((f) => f()) }

  beforeEach(() => {
    callbacks = []
    frames = []
    disconnect = vi.fn()
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: Callback) { callbacks.push(cb) }
      observe() {}
      disconnect() { disconnect() }
    })
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => { frames.push(cb); return frames.length })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  afterEach(() => { vi.unstubAllGlobals() })

  it('dispatches a window resize when the host size changes', () => {
    const spy = vi.fn()
    window.addEventListener('resize', spy)
    const el = document.createElement('div')
    observeHostResize(el)
    callbacks[0]?.([{ contentRect: { width: 100, height: 50 } }])
    flush()
    callbacks[0]?.([{ contentRect: { width: 120, height: 50 } }])
    flush()
    window.removeEventListener('resize', spy)
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('stays quiet when the same element is observed again with an unchanged size', () => {
    const spy = vi.fn()
    window.addEventListener('resize', spy)
    const el = document.createElement('div')
    observeHostResize(el)
    callbacks[0]?.([{ contentRect: { width: 100, height: 50 } }])
    flush()
    observeHostResize(el)
    callbacks[1]?.([{ contentRect: { width: 100, height: 50 } }])
    flush()
    window.removeEventListener('resize', spy)
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('disconnects on stop', () => {
    const stop = observeHostResize(document.createElement('div'))
    stop()
    expect(disconnect).toHaveBeenCalled()
  })
})
