import { describe, expect, it } from 'vitest'
import type { CompanionSettings } from '../api'
import { CompanionController, SLEEP_AFTER_MS, type CompanionEnv } from './companionController'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { standingAt } from './movement'
import { emptyRuntime } from './reminders'
import type { CompanionState, HideSpot } from './types'

const START = new Date(2026, 5, 10, 12, 0, 0).getTime()
const SPOT: HideSpot = { edge: 'left', line: 48, along: 300 }

interface SceneEnv extends CompanionEnv {
  time: number
  random: number
}

function makeEnv(over: Partial<CompanionEnv> = {}): SceneEnv {
  const env: SceneEnv = {
    time: START,
    random: 0.3,
    now: () => env.time,
    rng: () => env.random,
    viewport: () => ({ w: 1200, h: 800 }),
    floorY: () => 776,
    avoidRects: () => [],
    isOverEditor: () => false,
    isDailyNoteMissing: () => Promise.resolve(false),
    loadRuntime: () => emptyRuntime(),
    saveRuntime: () => undefined,
    loadWords: () => undefined,
    saveWords: () => undefined,
    ...over,
  }
  return env
}

function settings(): CompanionSettings {
  return {
    ...structuredClone(DEFAULT_COMPANION_SETTINGS),
    reminders: {
      ...structuredClone(DEFAULT_COMPANION_SETTINGS.reminders),
      daily: { enabled: false, time: '10:00' },
      stretch: { enabled: false, disabledExercises: [] },
      break: { enabled: false, everyMinutes: 50 },
    },
  }
}

/** Runs ticks of 100 ms and records every state the creature was in. */
function run(env: SceneEnv, c: CompanionController, ms: number): Set<CompanionState> {
  const seen = new Set<CompanionState>()
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    env.time += 100
    c.tick(100)
    seen.add(c.getSnapshot().state)
  }
  return seen
}

describe('hiding behind a window part', () => {
  it('walks to the part, slips behind it and steps out again', () => {
    const env = makeEnv({ hideSpots: () => [SPOT] })
    env.random = 0.05
    const c = new CompanionController(env, settings())
    let clipped = false
    let hid = false
    for (let i = 0; i < 1000 && !(hid && c.getSnapshot().state === 'idle'); i++) {
      env.time += 100
      c.tick(100)
      if (c.getSnapshot().state === 'hide') {
        hid = true
        if (c.getClip() !== null) clipped = true
      }
    }
    expect(hid).toBe(true)
    expect(clipped).toBe(true)
    expect(c.getSnapshot().state).toBe('idle')
    expect(c.getClip()).toBeNull()
    // It ends beside the part, never on top of it.
    expect(c.getPosition()).toEqual(standingAt(SPOT, 64))
  })

  it('just walks to a resting place when there is nothing to hide behind', () => {
    const env = makeEnv({ hideSpots: () => [] })
    env.random = 0.05
    const c = new CompanionController(env, settings())
    expect(run(env, c, 40_000).has('hide')).toBe(false)
  })

  it('does not hide spots under the text cursor', () => {
    const env = makeEnv({ hideSpots: () => [SPOT], avoidRects: () => [{ left: 0, top: 200, right: 400, bottom: 500 }] })
    env.random = 0.05
    const c = new CompanionController(env, settings())
    expect(run(env, c, 40_000).has('hide')).toBe(false)
  })

  it('a click while peeking ends the hide next to the part', () => {
    const env = makeEnv({ hideSpots: () => [SPOT] })
    env.random = 0.05
    const c = new CompanionController(env, settings())
    for (let i = 0; i < 400 && c.getSnapshot().state !== 'hide'; i++) {
      env.time += 100
      c.tick(100)
    }
    expect(c.getSnapshot().state).toBe('hide')
    env.time += 3500
    c.tick(100)
    c.click()
    expect(c.getSnapshot().state).toBe('happy')
    expect(c.getPosition()).toEqual(standingAt(SPOT, 64))
  })
})

describe('ball of yarn', () => {
  it('puts a ball on the floor and bats it', () => {
    const env = makeEnv({ props: true })
    env.random = 0.2
    const c = new CompanionController(env, settings())
    const seen = run(env, c, 40_000)
    expect(seen.has('toy')).toBe(true)
    const ball = c.getToy()
    expect(ball).not.toBeNull()
    expect(ball!.y + ball!.d).toBeLessThanOrEqual(776)
  })

  it('does not play when the creature has no props', () => {
    const env = makeEnv()
    env.random = 0.2
    const c = new CompanionController(env, settings())
    expect(run(env, c, 40_000).has('toy')).toBe(false)
    expect(c.getToy()).toBeNull()
  })
})

describe('basket', () => {
  it('sleeps in the basket', () => {
    const env = makeEnv({ props: true })
    const c = new CompanionController(env, settings())
    expect(c.getBasket()).not.toBeNull()
    run(env, c, SLEEP_AFTER_MS + 60_000)
    expect(c.getSnapshot().state).toBe('sleep')
    expect(c.getSnapshot().inBasket).toBe(true)
  })

  it('sleeps on the floor when it has no basket', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings())
    expect(c.getBasket()).toBeNull()
    run(env, c, SLEEP_AFTER_MS + 60_000)
    expect(c.getSnapshot().state).toBe('sleep')
    expect(c.getSnapshot().inBasket).toBe(false)
  })

  it('gives the hovering ghost no basket', () => {
    const env = makeEnv({ props: true })
    const c = new CompanionController(env, { ...settings(), creature: 'ghost' })
    expect(c.getBasket()).toBeNull()
  })
})
