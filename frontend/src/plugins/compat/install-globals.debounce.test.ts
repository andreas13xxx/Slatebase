import { describe, it, expect, vi, afterEach } from 'vitest'
import { installObsidianGlobals } from './install-globals'

installObsidianGlobals()
type Debounce = (fn: (...a: unknown[]) => unknown, delay: number, reset?: boolean) =>
  ((...a: unknown[]) => void) & { cancel(): void; run(): unknown }
const debounce = (window.obsidian as unknown as { debounce: Debounce }).debounce

describe('obsidian.debounce', () => {
  afterEach(() => { vi.useRealTimers() })

  it('forwards the receiver to an unbound method (plugin pattern)', () => {
    vi.useFakeTimers()
    const seen: unknown[] = []
    class P {
      v = 1
      inner() { seen.push(this) }
      run = debounce(this.inner, 50, true)
    }
    const p = new P()
    p.run()
    vi.advanceTimersByTime(60)
    expect(seen).toEqual([p])
  })

  it('run() fires a pending call with the receiver and arguments', () => {
    const fn = vi.fn(function (this: unknown, ..._a: unknown[]) { return this })
    const d = debounce(fn, 1000)
    const obj = { d }
    obj.d('x')
    expect(obj.d.run()).toBe(obj)
    expect(fn).toHaveBeenCalledWith('x')
  })
})
