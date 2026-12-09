import { beforeEach, describe, expect, it } from 'vitest'
import type { CompanionSettings } from '../api'
import {
  CompanionController,
  FEED_COOLDOWN_MS,
  SLEEP_AFTER_MS,
  STROKE_DISTANCE_PX,
  THOUGHT_MS,
  type CompanionEnv,
} from './companionController'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { emptyRuntime, type ReminderRuntime } from './reminders'
import type { ThoughtKind } from './types'

/** 2026-06-10 12:00 local: outside the default quiet hours. */
const START = new Date(2026, 5, 10, 12, 0, 0).getTime()
const TODAY = '2026-06-10'

interface FakeEnv extends CompanionEnv {
  time: number
  runtime: ReminderRuntime
}

function makeEnv(): FakeEnv {
  const env: FakeEnv = {
    time: START,
    runtime: emptyRuntime(),
    now: () => env.time,
    rng: () => 0.3,
    viewport: () => ({ w: 1200, h: 800 }),
    floorY: () => 776,
    avoidRects: () => [],
    isOverEditor: () => false,
    isDailyNoteMissing: () => Promise.resolve(false),
    loadRuntime: () => env.runtime,
    saveRuntime: (r) => { env.runtime = r },
    loadWords: () => undefined,
    saveWords: () => undefined,
  }
  return env
}

function settings(over: Partial<CompanionSettings> = {}, mood = 60): CompanionSettings {
  const base = structuredClone(DEFAULT_COMPANION_SETTINGS)
  return {
    ...base,
    reminders: {
      ...base.reminders,
      daily: { enabled: false, time: '10:00' },
      stretch: { enabled: false, disabledExercises: [] },
      break: { enabled: false, everyMinutes: 50 },
    },
    // moodDay = today: no drift on construction, so `mood` stays as given.
    progress: { ...base.progress, mood, moodDay: TODAY },
    ...over,
  }
}

function advance(env: FakeEnv, c: CompanionController, ms: number, stayAwake = false): void {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    env.time += 100
    if (stayAwake) c.notifyPointer({ x: 5, y: 5 })
    c.tick(100)
  }
}

/** Records every thought kind the snapshot shows. */
function watch(c: CompanionController): ThoughtKind[] {
  const seen: ThoughtKind[] = []
  c.subscribe(() => {
    const kind = c.getSnapshot().thought?.kind
    if (kind !== undefined && seen[seen.length - 1] !== kind) seen.push(kind)
  })
  return seen
}

describe('CompanionController thoughts and care', () => {
  let env: FakeEnv
  beforeEach(() => { env = makeEnv() })

  it('answers a meal with "fed", and a second one inside the cooldown with "full"', () => {
    const c = new CompanionController(env, settings())
    expect(c.getFeedCooldownMs()).toBe(0)
    c.feed()
    expect(c.getSnapshot().thought?.kind).toBe('fed')
    expect(c.getFeedCooldownMs()).toBe(FEED_COOLDOWN_MS)
    env.time += 60_000
    c.feed()
    expect(c.getSnapshot().thought?.kind).toBe('full')
    expect(c.getFeedCooldownMs()).toBe(FEED_COOLDOWN_MS - 60_000)
    env.time += FEED_COOLDOWN_MS
    expect(c.getFeedCooldownMs()).toBe(0)
  })

  it('does not feed or purr when care is off', () => {
    const base = settings()
    const c = new CompanionController(env, { ...base, care: { enabled: false } })
    c.feed()
    c.pet()
    c.strokeMove(STROKE_DISTANCE_PX * 3)
    expect(c.getSnapshot().thought).toBeNull()
  })

  it('lets a thought disappear by itself', () => {
    const c = new CompanionController(env, settings())
    c.feed()
    advance(env, c, THOUGHT_MS - 500)
    expect(c.getSnapshot().thought).not.toBeNull()
    advance(env, c, 1000)
    expect(c.getSnapshot().thought).toBeNull()
  })

  it('never overwrites an open speech bubble', () => {
    const c = new CompanionController(env, settings())
    c.say('Reminder text')
    c.feed()
    c.pet()
    expect(c.getSnapshot().bubble?.kind).toBe('custom')
    expect(c.getSnapshot().thought).toBeNull()
  })

  it('gives way to a bubble that arrives while a thought is shown', () => {
    const c = new CompanionController(env, settings())
    c.feed()
    expect(c.getSnapshot().thought).not.toBeNull()
    c.say('Now this')
    expect(c.getSnapshot().thought).toBeNull()
  })

  it('varies the text: the variant follows the random source', () => {
    env.rng = () => 0.99
    const c = new CompanionController(env, settings())
    c.feed()
    expect(c.getSnapshot().thought?.variant).toBe(2)
  })

  it('strokes by pointer travel, with a cooldown, and endStroke resets the distance', () => {
    const c = new CompanionController(env, settings())
    c.strokeMove(STROKE_DISTANCE_PX - 10)
    expect(c.getSnapshot().thought).toBeNull()
    c.endStroke()
    c.strokeMove(STROKE_DISTANCE_PX - 10)
    expect(c.getSnapshot().thought).toBeNull()
    c.strokeMove(20)
    expect(c.getSnapshot().thought?.kind).toBe('purr')
    // Right after: still in the pet cooldown, so more travel does nothing new.
    advance(env, c, THOUGHT_MS + 500)
    c.strokeMove(STROKE_DISTANCE_PX)
    expect(c.getSnapshot().thought).toBeNull()
    advance(env, c, 10_000)
    c.strokeMove(STROKE_DISTANCE_PX)
    expect(c.getSnapshot().thought?.kind).toBe('purr')
  })

  it('purrs on an explicit stroke even inside the cooldown', () => {
    const c = new CompanionController(env, settings())
    c.pet()
    advance(env, c, THOUGHT_MS + 500)
    c.pet()
    expect(c.getSnapshot().thought?.kind).toBe('purr')
  })

  it('announces the start and the end of a focus session, and reports phase and time', () => {
    const c = new CompanionController(env, settings())
    expect(c.getFocusInfo()).toBeNull()
    c.toggleFocus()
    expect(c.getSnapshot().thought?.kind).toBe('focusStart')
    expect(c.getFocusInfo()?.phase).toBe('work')
    expect(c.getFocusInfo()?.remainingMs).toBe(DEFAULT_COMPANION_SETTINGS.focus.workMinutes * 60_000)
    c.toggleFocus()
    expect(c.getSnapshot().thought?.kind).toBe('focusEnd')
    expect(c.getFocusInfo()).toBeNull()
  })

  it('replaces the break bubble by "focus ended" when the user ends the session', () => {
    const c = new CompanionController(env, settings())
    c.toggleFocus()
    advance(env, c, DEFAULT_COMPANION_SETTINGS.focus.workMinutes * 60_000 + 1000)
    expect(c.getSnapshot().bubble?.kind).toBe('focusBreak')
    c.toggleFocus()
    expect(c.getSnapshot().bubble).toBeNull()
    expect(c.getSnapshot().thought?.kind).toBe('focusEnd')
  })

  it('gets hungry when its mood is low, but only rarely', () => {
    const c = new CompanionController(env, settings({}, 30))
    const seen = watch(c)
    advance(env, c, 6 * 60_000, true)
    expect(seen.filter((k) => k === 'hungry')).toHaveLength(1)
  })

  it('gets hungry after a long time without a meal even when content', () => {
    const c = new CompanionController(env, settings({}, 60))
    const seen = watch(c)
    advance(env, c, 3 * 60_000, true)
    expect(seen).not.toContain('hungry')
    env.time += 2 * 60 * 60_000
    advance(env, c, 60_000, true)
    expect(seen).toContain('hungry')
  })

  it('is not hungry when care is off', () => {
    const c = new CompanionController(env, { ...settings({}, 30), care: { enabled: false } })
    const seen = watch(c)
    advance(env, c, 6 * 60_000, true)
    expect(seen).not.toContain('hungry')
  })

  it('dreams while asleep', () => {
    const c = new CompanionController(env, settings())
    const seen = watch(c)
    advance(env, c, SLEEP_AFTER_MS + 3 * 60_000)
    expect(c.getSnapshot().state).toBe('sleep')
    expect(seen).toContain('dream')
  })

  it('keeps quiet while the user types', () => {
    const c = new CompanionController(env, settings({}, 30))
    const seen = watch(c)
    for (let i = 0; i < 300; i++) {
      c.notifyKey()
      advance(env, c, 1000)
    }
    expect(seen).toHaveLength(0)
  })

  it('keeps quiet during a focus work phase, except for its own messages', () => {
    const c = new CompanionController(env, settings({}, 30))
    const seen = watch(c)
    c.toggleFocus()
    advance(env, c, 10 * 60_000)
    expect(seen).toEqual(['focusStart'])
  })
})
