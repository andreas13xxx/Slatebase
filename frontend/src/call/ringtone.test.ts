import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RING_INTERVAL_MS, startRingtone } from './ringtone'

function installAudioContext() {
  const oscillator = { type: '', frequency: { value: 0 }, connect: vi.fn(() => ({ connect: vi.fn() })), start: vi.fn(), stop: vi.fn() }
  const gain = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() }
  const created = { oscillators: 0 }
  class FakeContext {
    state = 'running'
    currentTime = 0
    destination = {}
    createOscillator() { created.oscillators++; return oscillator }
    createGain() { return gain }
    resume() { return Promise.resolve() }
  }
  vi.stubGlobal('AudioContext', FakeContext)
  return created
}

describe('startRingtone', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('rings at once and repeats until stopped', () => {
    const created = installAudioContext()
    const stop = startRingtone()
    expect(created.oscillators).toBe(2)
    vi.advanceTimersByTime(RING_INTERVAL_MS)
    expect(created.oscillators).toBe(4)
    stop()
    vi.advanceTimersByTime(RING_INTERVAL_MS * 3)
    expect(created.oscillators).toBe(4)
  })

  it('stays silent without Web Audio', () => {
    vi.stubGlobal('AudioContext', undefined)
    const stop = startRingtone()
    expect(() => { vi.advanceTimersByTime(RING_INTERVAL_MS); stop() }).not.toThrow()
  })
})
