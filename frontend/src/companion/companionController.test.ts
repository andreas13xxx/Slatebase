import { beforeEach, describe, expect, it } from 'vitest'
import type { CompanionSettings } from '../api'
import { CompanionController, REMINDER_PATIENCE_MS, SLEEP_AFTER_MS, type CompanionEnv } from './companionController'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { emptyRuntime, type ReminderRuntime } from './reminders'
import type { Rect } from './types'
import type { WordCounterState } from './wordCounter'

interface FakeEnv extends CompanionEnv {
  time: number
  avoid: Rect[]
  overEditor: boolean
  dailyMissing: boolean
  runtime: ReminderRuntime
  words: WordCounterState | undefined
}

/** 2026-06-10 12:00 local: outside the default quiet hours. */
const START = new Date(2026, 5, 10, 12, 0, 0).getTime()

function makeEnv(): FakeEnv {
  const env: FakeEnv = {
    time: START,
    avoid: [],
    overEditor: false,
    dailyMissing: true,
    runtime: emptyRuntime(),
    words: undefined,
    now: () => env.time,
    rng: () => 0.3,
    viewport: () => ({ w: 1200, h: 800 }),
    floorY: () => 776,
    avoidRects: () => env.avoid,
    isOverEditor: () => env.overEditor,
    isDailyNoteMissing: () => Promise.resolve(env.dailyMissing),
    loadRuntime: () => env.runtime,
    saveRuntime: (r) => { env.runtime = r },
    loadWords: () => env.words,
    saveWords: (s) => { env.words = s },
  }
  return env
}

function settings(over: Partial<CompanionSettings> = {}): CompanionSettings {
  return {
    ...structuredClone(DEFAULT_COMPANION_SETTINGS),
    // Keep the clock-driven reminders out of the way unless a test wants them.
    reminders: {
      ...structuredClone(DEFAULT_COMPANION_SETTINGS.reminders),
      daily: { enabled: false, time: '10:00' },
      stretch: { enabled: false, disabledExercises: [] },
      break: { enabled: false, everyMinutes: 50 },
    },
    ...over,
  }
}

/** Advances fake time and runs ticks of 100 ms. */
function advance(env: FakeEnv, c: CompanionController, ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    env.time += 100
    c.tick(100)
  }
}

describe('CompanionController', () => {
  let env: FakeEnv
  beforeEach(() => { env = makeEnv() })

  it('starts idle on the floor, inside the window', () => {
    const c = new CompanionController(env, settings())
    const p = c.getPosition()
    expect(c.getSnapshot().state).toBe('idle')
    expect(p.x).toBeGreaterThanOrEqual(0)
    expect(p.x + 64).toBeLessThanOrEqual(1200)
    expect(p.y + 64).toBeLessThanOrEqual(776)
  })

  it('does nothing when switched off', () => {
    const c = new CompanionController(env, settings({ enabled: false }))
    c.notify('noteSaved')
    expect(c.getSnapshot().state).toBe('idle')
    expect(c.getSnapshot().hidden).toBe(true)
  })

  it('celebrates a saved note and returns to idle', () => {
    const c = new CompanionController(env, settings())
    c.notify('noteSaved')
    expect(c.getSnapshot().state).toBe('happy')
    advance(env, c, 2000)
    expect(c.getSnapshot().state).toBe('idle')
  })

  it('falls asleep after five minutes without input, and wakes on a key', () => {
    const c = new CompanionController(env, settings())
    advance(env, c, SLEEP_AFTER_MS + 30_000)
    expect(c.getSnapshot().state).toBe('sleep')
    c.notifyKey()
    expect(c.getSnapshot().state).toBe('idle')
  })

  it('shrinks while typing and recovers afterwards', () => {
    const c = new CompanionController(env, settings({ whileTyping: 'shrink' }))
    c.notifyKey()
    expect(c.getSnapshot().scale).toBeLessThan(1)
    expect(c.getSnapshot().interactive).toBe(false)
    advance(env, c, 2000)
    expect(c.getSnapshot().scale).toBe(1)
  })

  it('hides while typing when set to hide, and ignores typing when set to none', () => {
    const hide = new CompanionController(env, settings({ whileTyping: 'hide' }))
    hide.notifyKey()
    expect(hide.getSnapshot().hidden).toBe(true)
    const none = new CompanionController(env, settings({ whileTyping: 'none' }))
    none.notifyKey()
    expect(none.getSnapshot().hidden).toBe(false)
    expect(none.getSnapshot().scale).toBe(1)
  })

  it('leaves the area around the text cursor', () => {
    const c = new CompanionController(env, settings())
    const p = c.getPosition()
    env.avoid = [{ left: p.x - 50, top: p.y - 50, right: p.x + 200, bottom: p.y + 200 }]
    advance(env, c, 400)
    expect(c.getSnapshot().state).toBe('walk')
    advance(env, c, 20_000)
    const q = c.getPosition()
    const box = { left: q.x, top: q.y, right: q.x + 64, bottom: q.y + 64 }
    const overlaps = box.left < env.avoid[0]!.right && box.right > env.avoid[0]!.left && box.top < env.avoid[0]!.bottom && box.bottom > env.avoid[0]!.top
    expect(overlaps).toBe(false)
  })

  it('walks over and shows the break reminder, then snoozes it on request', () => {
    const s = settings()
    s.reminders.break = { enabled: true, everyMinutes: 10 }
    s.reminders.snoozeMinutes = 5
    const c = new CompanionController(env, s)
    for (let i = 0; i < 700 && c.getSnapshot().bubble === null; i++) {
      env.time += 1000
      c.notifyPointer({ x: 5, y: 5 })
      c.tick(1000)
    }
    // The creature walks to the reminder spot first; keep the clock running.
    advance(env, c, 30_000)
    const bubble = c.getSnapshot().bubble
    expect(bubble?.kind).toBe('break')
    expect(c.getSnapshot().state).toBe('remind')

    c.answerBubble('snooze')
    expect(c.getSnapshot().bubble).toBeNull()
    expect(c.getSnapshot().state).toBe('idle')
    expect(env.runtime.snoozedUntil.break).toBeGreaterThan(env.time)
  })

  it('turns an ignored reminder into a snooze after a while', () => {
    const s = settings()
    s.reminders.break = { enabled: true, everyMinutes: 10 }
    const c = new CompanionController(env, s)
    for (let i = 0; i < 700 && c.getSnapshot().bubble === null; i++) {
      env.time += 1000
      c.notifyPointer({ x: 5, y: 5 })
      c.tick(1000)
    }
    advance(env, c, 30_000)
    expect(c.getSnapshot().bubble).not.toBeNull()
    advance(env, c, REMINDER_PATIENCE_MS + 1000)
    expect(c.getSnapshot().bubble?.kind).not.toBe('break')
  })

  it('does not interrupt typing with a reminder', () => {
    const s = settings()
    s.reminders.break = { enabled: true, everyMinutes: 10 }
    const c = new CompanionController(env, s)
    for (let i = 0; i < 700; i++) {
      env.time += 1000
      c.notifyKey()
      c.tick(1000)
    }
    expect(c.getSnapshot().bubble).toBeNull()
  })

  it('counts written words and celebrates the goal once', () => {
    const s = settings()
    s.wordGoal = { enabled: true, perDay: 50, show: 'bubble' }
    const c = new CompanionController(env, s)
    c.observeWords('tab', 100)
    c.observeWords('tab', 130)
    expect(c.getSnapshot().bubble).toBeNull()
    c.observeWords('tab', 160)
    expect(c.getSnapshot().bubble?.kind).toBe('goal')
    c.answerBubble('done')
    c.observeWords('tab', 200)
    expect(c.getSnapshot().bubble).toBeNull()
  })

  it('shows the word count on click when the goal is active', () => {
    const s = settings()
    s.wordGoal = { enabled: true, perDay: 500, show: 'onClick' }
    const c = new CompanionController(env, s)
    c.click()
    expect(c.getSnapshot().bubble?.kind).toBe('words')
  })

  it('does not count words while the goal is off', () => {
    const c = new CompanionController(env, settings())
    c.observeWords('tab', 10)
    c.observeWords('tab', 40)
    c.click()
    expect(c.getSnapshot().bubble).toBeNull()
  })

  it('follows the pointer to play, but never over the editor', () => {
    const c = new CompanionController(env, settings({ followPointer: true }))
    env.rng = () => 0
    c.notifyPointer({ x: 400, y: 300 })
    expect(c.getSnapshot().state).toBe('play')
    const before = c.getPosition()
    advance(env, c, 500)
    expect(c.getPosition().y).toBeLessThan(before.y)

    const d = new CompanionController(env, settings({ followPointer: true }))
    env.overEditor = true
    d.notifyPointer({ x: 400, y: 300 })
    expect(d.getSnapshot().state).toBe('idle')
  })

  it('can be dragged and stays inside the window', () => {
    const c = new CompanionController(env, settings())
    c.beginDrag()
    c.dragTo({ x: -500, y: 9000 })
    expect(c.getPosition()).toEqual({ x: 0, y: 736 })
    c.endDrag()
  })

  it('jumps instead of walking with reduced motion', () => {
    const c = new CompanionController(env, settings())
    c.configure(settings(), true)
    c.notify('noteCreated')
    advance(env, c, 200)
    expect(c.getSnapshot().state).toBe('inspect')
  })

  it('rests while the page is hidden', () => {
    const c = new CompanionController(env, settings())
    c.setPageVisible(false)
    expect(c.getSnapshot().hidden).toBe(true)
    c.setPageVisible(true)
    expect(c.getSnapshot().hidden).toBe(false)
  })
})

describe('CompanionController: a waiting reminder is never lost', () => {
  it('still shows the reminder after the creature was dragged on its way', () => {
    const env = makeEnv()
    const s = settings()
    s.reminders.break = { enabled: true, everyMinutes: 10 }
    const c = new CompanionController(env, s)
    for (let i = 0; i < 700 && (c as unknown as { pending: unknown }).pending === null; i++) {
      env.time += 1000
      c.notifyPointer({ x: 5, y: 5 })
      c.tick(1000)
    }
    c.beginDrag()
    c.endDrag()
    for (let i = 0; i < 60; i++) {
      env.time += 1000
      c.tick(1000)
    }
    expect(c.getSnapshot().bubble?.kind).toBe('break')
  })

  it('keeps walking to the reminder when a note is saved on the way', () => {
    const env = makeEnv()
    const s = settings()
    s.reminders.break = { enabled: true, everyMinutes: 10 }
    const c = new CompanionController(env, s)
    for (let i = 0; i < 700 && (c as unknown as { pending: unknown }).pending === null; i++) {
      env.time += 1000
      c.notifyPointer({ x: 5, y: 5 })
      c.tick(1000)
    }
    c.notify('noteSaved')
    c.notify('noteCreated')
    for (let i = 0; i < 60; i++) {
      env.time += 1000
      c.tick(1000)
    }
    expect(c.getSnapshot().bubble?.kind).toBe('break')
  })
})
