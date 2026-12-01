import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { ReminderScheduler, isQuietTime, localDate, parseTime } from './reminders'

const base = DEFAULT_COMPANION_SETTINGS.reminders
const MIN = 60_000
/** A local noon, well outside the default quiet hours. */
const noon = new Date(2026, 5, 10, 12, 0, 0).getTime()

function settings(over: Partial<typeof base> = {}) {
  return {
    ...base,
    daily: { ...base.daily, enabled: false },
    ...over,
  }
}

/** Runs the scheduler minute by minute with continuous activity. */
function run(s: ReminderScheduler, from: number, minutes: number): Array<string | null> {
  const out: Array<string | null> = []
  for (let i = 1; i <= minutes; i++) {
    const now = from + i * MIN
    s.recordActivity(now)
    out.push(s.poll(now))
  }
  return out
}

describe('quiet hours', () => {
  const quiet = { enabled: true, from: '22:00', to: '07:00' }
  it('covers a window that crosses midnight', () => {
    expect(isQuietTime(new Date(2026, 5, 10, 23, 30).getTime(), quiet)).toBe(true)
    expect(isQuietTime(new Date(2026, 5, 10, 3, 0).getTime(), quiet)).toBe(true)
    expect(isQuietTime(new Date(2026, 5, 10, 12, 0).getTime(), quiet)).toBe(false)
    expect(isQuietTime(new Date(2026, 5, 10, 7, 0).getTime(), quiet)).toBe(false)
  })
  it('can be switched off, and an empty window is never quiet', () => {
    expect(isQuietTime(new Date(2026, 5, 10, 23, 30).getTime(), { ...quiet, enabled: false })).toBe(false)
    expect(isQuietTime(noon, { enabled: true, from: '10:00', to: '10:00' })).toBe(false)
  })
  it('parses HH:mm', () => {
    expect(parseTime('07:05')).toBe(425)
  })
})

describe('ReminderScheduler', () => {
  it('fires a break after the configured active minutes', () => {
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 30 } }), noon)
    const results = run(s, noon, 31)
    expect(results.indexOf('break')).toBe(29)
  })

  it('does not count idle time', () => {
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 10 } }), noon)
    let fired = false
    for (let i = 1; i <= 30; i++) {
      if (s.poll(noon + i * MIN) === 'break') fired = true
    }
    expect(fired).toBe(false)
  })

  it('alternates stretches half an interval after breaks', () => {
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 20 } }), noon)
    const results = run(s, noon, 70).filter((r) => r !== null)
    expect(results.slice(0, 3)).toEqual(['break', 'stretch', 'break'])
  })

  it('holds everything back during quiet hours', () => {
    const night = new Date(2026, 5, 10, 23, 0).getTime()
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 10 } }), night)
    expect(run(s, night, 30).every((r) => r === null)).toBe(true)
  })

  it('snoozes a kind and brings it back afterwards', () => {
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 10 }, snoozeMinutes: 5 }), noon)
    const first = run(s, noon, 10)
    expect(first[9]).toBe('break')
    const afterFire = noon + 10 * MIN
    s.snooze('break', afterFire)
    const next = run(s, afterFire, 20)
    expect(next.indexOf('break')).toBeGreaterThanOrEqual(9)
  })

  it('stays silent for a kind switched off for today', () => {
    const s = new ReminderScheduler(settings({ break: { enabled: true, everyMinutes: 10 } }), noon)
    s.offForToday('break', noon)
    expect(run(s, noon, 40).includes('break')).toBe(false)
  })

  it('asks for the daily note once per day after the set time', () => {
    const early = new Date(2026, 5, 10, 9, 0).getTime()
    const s = new ReminderScheduler({ ...base, break: { enabled: false, everyMinutes: 50 }, stretch: { ...base.stretch, enabled: false } }, early)
    expect(s.poll(early)).toBeNull()
    const ten = new Date(2026, 5, 10, 10, 5).getTime()
    expect(s.poll(ten)).toBe('daily')
    expect(s.poll(ten + MIN)).toBeNull()
    const nextDay = new Date(2026, 5, 11, 10, 5).getTime()
    expect(s.poll(nextDay)).toBe('daily')
  })

  it('asks again after snoozing the daily reminder', () => {
    const ten = new Date(2026, 5, 10, 10, 5).getTime()
    const s = new ReminderScheduler({ ...base, break: { enabled: false, everyMinutes: 50 }, stretch: { ...base.stretch, enabled: false }, snoozeMinutes: 10 }, ten)
    expect(s.poll(ten)).toBe('daily')
    s.snooze('daily', ten)
    expect(s.poll(ten + 5 * MIN)).toBeNull()
    expect(s.poll(ten + 11 * MIN)).toBe('daily')
  })

  it('formats local dates', () => {
    expect(localDate(new Date(2026, 0, 5, 12).getTime())).toBe('2026-01-05')
  })
})
