import { beforeEach, describe, expect, it } from 'vitest'
import type { CompanionSettings } from '../api'
import { MOOD_FLOOR, adjustMood, clampMood, driftMood, emptyProgress, moodLevel, newBadges, recordWritingDay, type Progress } from './badges'
import { CompanionController, type CompanionEnv } from './companionController'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { emptyRuntime, type ReminderRuntime } from './reminders'
import type { OpenTasks } from './tasks'

interface FakeEnv extends CompanionEnv {
  time: number
  runtime: ReminderRuntime
  progress: Progress[]
  tasks: (OpenTasks & { path: string }) | null
  note: string | null
}

/** 2026-06-10 12:00 local: outside the default quiet hours. */
const START = new Date(2026, 5, 10, 12, 0, 0).getTime()

function makeEnv(): FakeEnv {
  const env: FakeEnv = {
    time: START,
    runtime: emptyRuntime(),
    progress: [],
    tasks: null,
    note: null,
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
    saveProgress: (p) => { env.progress.push(p) },
    loadOpenTasks: () => Promise.resolve(env.tasks),
    pickNoteOfDay: () => Promise.resolve(env.note),
  }
  return env
}

function settings(over: Partial<CompanionSettings> = {}): CompanionSettings {
  return {
    ...structuredClone(DEFAULT_COMPANION_SETTINGS),
    reminders: {
      ...structuredClone(DEFAULT_COMPANION_SETTINGS.reminders),
      daily: { enabled: false, time: '10:00' },
      stretch: { enabled: false, disabledExercises: [] },
      break: { enabled: false, everyMinutes: 50 },
    },
    ...over,
  }
}

function advance(env: FakeEnv, c: CompanionController, ms: number): void {
  for (let elapsed = 0; elapsed < ms; elapsed += 100) {
    env.time += 100
    c.tick(100)
  }
}

describe('focus mode', () => {
  let env: FakeEnv
  beforeEach(() => { env = makeEnv() })

  it('lets the creature sleep while the user works, and speaks up for the break', () => {
    const c = new CompanionController(env, settings({ focus: { workMinutes: 5, breakMinutes: 1 } }))
    c.toggleFocus()
    expect(c.getFocusPhase()).toBe('work')
    advance(env, c, 20_000) // walks to a resting spot first
    expect(c.getSnapshot().state).toBe('sleep')

    c.notifyKey()
    advance(env, c, 300)
    expect(c.getSnapshot().state).toBe('sleep')

    while (c.getFocusPhase() === 'work') advance(env, c, 100)
    expect(c.getFocusPhase()).toBe('break')
    expect(c.getSnapshot().bubble?.kind).toBe('focusBreak')

    while (c.getFocusPhase() === 'break') advance(env, c, 100)
    expect(c.getFocusPhase()).toBe('work')
    expect(c.getSnapshot().bubble?.kind).toBe('focusWork')
  })

  it('ends on a second toggle and when the companion is switched off', () => {
    const c = new CompanionController(env, settings())
    c.toggleFocus()
    c.toggleFocus()
    expect(c.getFocusPhase()).toBeNull()
    c.toggleFocus()
    c.configure(settings({ enabled: false }), false)
    expect(c.getFocusPhase()).toBeNull()
  })
})

describe('own reminders', () => {
  it('shows the text at its time and not again after "done"', () => {
    const env = makeEnv()
    const list = [{ id: 'r1', text: 'Water the plants', time: '11:00', repeat: 'daily' as const, enabled: true }]
    const c = new CompanionController(env, settings({ customReminders: list }))
    advance(env, c, 20_000) // the creature walks to a resting spot before it speaks
    const bubble = c.getSnapshot().bubble
    expect(bubble?.kind).toBe('custom')
    expect(bubble?.text).toBe('Water the plants')

    c.answerBubble('done')
    advance(env, c, 5000)
    expect(c.getSnapshot().bubble).toBeNull()
    expect(env.runtime.customFired['r1']).toBe('2026-06-10')
  })
})

describe('task reminder and note of the day', () => {
  it('names the open tasks once per day', async () => {
    const env = makeEnv()
    env.tasks = { count: 3, firstLine: 4, heading: 'Work', path: 'daily/2026-06-10.md' }
    const c = new CompanionController(env, settings({ taskReminder: { enabled: true, time: '09:00' } }))
    advance(env, c, 1200)
    await Promise.resolve()
    await Promise.resolve()
    advance(env, c, 20_000)
    const bubble = c.getSnapshot().bubble
    expect(bubble?.kind).toBe('tasks')
    expect(bubble?.count).toBe(3)
    expect(bubble?.path).toBe('daily/2026-06-10.md')
    expect(env.runtime.tasksCheckedOn).toBe('2026-06-10')
  })

  it('stays silent when no task is open', async () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings({ taskReminder: { enabled: true, time: '09:00' } }))
    advance(env, c, 1200)
    await Promise.resolve()
    await Promise.resolve()
    expect(c.getSnapshot().bubble).toBeNull()
  })

  it('offers a note of the day with its path', async () => {
    const env = makeEnv()
    env.note = 'Ideas/old.md'
    const c = new CompanionController(env, settings({ noteOfDay: { enabled: true, time: '09:00' } }))
    advance(env, c, 1200)
    await Promise.resolve()
    await Promise.resolve()
    advance(env, c, 20_000)
    expect(c.getSnapshot().bubble).toMatchObject({ kind: 'noteOfDay', path: 'Ideas/old.md' })
  })
})

describe('care and progress', () => {
  it('feeding raises the mood once per cooldown and never past 100', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings())
    c.feed()
    expect(env.progress.at(-1)?.mood).toBe(80)
    c.feed()
    expect(env.progress).toHaveLength(1)
    env.time += 11 * 60_000
    c.feed()
    expect(env.progress.at(-1)?.mood).toBe(100)
    expect(c.getSnapshot().mood).toBe('high')
  })

  it('does nothing when care is switched off', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings({ care: { enabled: false } }))
    c.feed()
    expect(env.progress).toHaveLength(0)
  })

  it('records a writing day, counts words and earns a first badge', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings({ wordGoal: { enabled: true, perDay: 5, show: 'bubble' } }))
    c.notifyKey()
    c.observeWords('a', 0)
    env.time += 1000
    c.notifyKey()
    c.observeWords('a', 6)
    const last = env.progress.at(-1)
    expect(last?.streak).toBe(1)
    expect(last?.totalWords).toBeGreaterThanOrEqual(5)
    expect(last?.badges).toContain('goal1')
  })
})

describe('review fixes', () => {
  it('lets a plugin\'s say-bubble go away by itself', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings())
    c.say('Hello')
    expect(c.getSnapshot().bubble?.text).toBe('Hello')
    advance(env, c, 21_000)
    expect(c.getSnapshot().bubble).toBeNull()
  })

  it('does not write the settings for every typed word', () => {
    const env = makeEnv()
    const c = new CompanionController(env, settings())
    c.notifyKey()
    c.observeWords('a', 0)
    for (let words = 1; words <= 30; words++) {
      env.time += 500
      c.observeWords('a', words)
    }
    expect(env.progress.length).toBeLessThanOrEqual(2)
  })

  it('keeps a due reminder waiting during a focus phase and shows it afterwards', () => {
    const env = makeEnv()
    const list = [{ id: 'r1', text: 'Stretch', time: '11:00', repeat: 'daily' as const, enabled: true }]
    const c = new CompanionController(env, settings({ customReminders: list, focus: { workMinutes: 5, breakMinutes: 1 } }))
    c.toggleFocus()
    advance(env, c, 60_000)
    expect(c.getSnapshot().bubble).toBeNull()
    while (c.getFocusPhase() === 'work') advance(env, c, 1000)
    advance(env, c, 30_000)
    expect(c.getSnapshot().bubble).not.toBeNull()
  })
})

describe('streaks, mood and badges (pure)', () => {
  it('extends a streak on the next day and restarts it after a gap', () => {
    let p = recordWritingDay(emptyProgress(), '2026-06-10')
    p = recordWritingDay(p, '2026-06-11')
    p = recordWritingDay(p, '2026-06-12')
    expect(p).toMatchObject({ streak: 3, bestStreak: 3 })
    expect(newBadges(p)).toContain('streak3')
    p = recordWritingDay(p, '2026-06-20')
    expect(p).toMatchObject({ streak: 1, bestStreak: 3 })
  })

  it('counts the same day only once and crosses month ends', () => {
    const p = recordWritingDay(emptyProgress(), '2026-05-31')
    expect(recordWritingDay(p, '2026-05-31')).toBe(p)
    expect(recordWritingDay(p, '2026-06-01').streak).toBe(2)
  })

  it('never punishes: mood stays at or above the floor', () => {
    expect(clampMood(-50)).toBe(MOOD_FLOOR)
    expect(clampMood(500)).toBe(100)
    const low = adjustMood({ ...emptyProgress(), mood: 35 }, -100)
    expect(low.mood).toBe(MOOD_FLOOR)
  })

  it('drifts toward its resting value once per day', () => {
    const high = { ...emptyProgress(), mood: 100, moodDay: '2026-06-09' }
    const next = driftMood(high, '2026-06-10')
    expect(next.mood).toBe(90)
    expect(driftMood(next, '2026-06-10')).toBe(next)
    expect(moodLevel(30)).toBe('low')
    expect(moodLevel(60)).toBe('ok')
    expect(moodLevel(90)).toBe('high')
  })
})
