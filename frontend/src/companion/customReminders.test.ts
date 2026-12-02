import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPANION_SETTINGS, normalizeCompanionSettings } from './defaults'
import { ReminderScheduler, emptyRuntime, findDueCustomReminder } from './reminders'

const at = (h: number, m: number, day = 2): number => new Date(2026, 11, day, h, m).getTime() // 2 Dec 2026 = Wednesday
const item = (over: Partial<ReturnType<typeof make>> = {}) => ({ ...make(), ...over })
function make() {
  return { id: 'a', text: 'Water the plants', time: '10:00', repeat: 'daily' as const, enabled: true }
}

describe('findDueCustomReminder', () => {
  it('waits for the time of day', () => {
    expect(findDueCustomReminder([item()], emptyRuntime(), at(9, 59))).toBeNull()
    expect(findDueCustomReminder([item()], emptyRuntime(), at(10, 0))?.id).toBe('a')
  })

  it('ignores switched-off reminders', () => {
    expect(findDueCustomReminder([item({ enabled: false })], emptyRuntime(), at(11, 0))).toBeNull()
  })

  it('fires once per day, and again the next day', () => {
    const runtime = emptyRuntime()
    runtime.customFired['a'] = '2026-12-02'
    expect(findDueCustomReminder([item()], runtime, at(11, 0))).toBeNull()
    expect(findDueCustomReminder([item()], runtime, at(11, 0, 3))?.id).toBe('a')
  })

  it('skips weekends for "weekdays"', () => {
    const list = [item({ repeat: 'weekdays' })]
    expect(findDueCustomReminder(list, emptyRuntime(), at(11, 0, 5))).toBeNull() // Saturday
    expect(findDueCustomReminder(list, emptyRuntime(), at(11, 0, 4))?.id).toBe('a') // Friday
  })

  it('never fires a "once" reminder again', () => {
    const runtime = emptyRuntime()
    runtime.customFired['a'] = '2026-11-01'
    expect(findDueCustomReminder([item({ repeat: 'once' })], runtime, at(11, 0))).toBeNull()
  })

  it('waits while snoozed', () => {
    const runtime = emptyRuntime()
    runtime.customSnoozed['a'] = at(11, 30)
    expect(findDueCustomReminder([item()], runtime, at(11, 0))).toBeNull()
    expect(findDueCustomReminder([item()], runtime, at(11, 31))?.id).toBe('a')
  })
})

describe('ReminderScheduler custom reminders', () => {
  it('holds them back during quiet hours and marks them when answered', () => {
    const s = new ReminderScheduler(DEFAULT_COMPANION_SETTINGS.reminders, at(8, 0))
    s.setCustom([item({ time: '06:00' })])
    expect(s.pollCustom(at(6, 30))).toBeNull() // quiet hours 22:00-07:00
    expect(s.pollCustom(at(8, 0))?.id).toBe('a')
    s.answerCustom('a', 'done', at(8, 0))
    expect(s.pollCustom(at(8, 5))).toBeNull()
  })

  it('snoozes by the configured minutes', () => {
    const s = new ReminderScheduler(DEFAULT_COMPANION_SETTINGS.reminders, at(8, 0))
    s.setCustom([item({ time: '08:00' })])
    s.answerCustom('a', 'snooze', at(8, 0))
    expect(s.pollCustom(at(8, 5))).toBeNull()
    expect(s.pollCustom(at(8, 11))?.id).toBe('a')
  })
})

describe('normalizeCompanionSettings customReminders', () => {
  it('drops invalid, duplicate and surplus entries', () => {
    const good = { id: 'a', text: ' Hi ', time: '09:00', repeat: 'once', enabled: true }
    const many = Array.from({ length: 30 }, (_, i) => ({ ...good, id: `x${i}` }))
    const result = normalizeCompanionSettings({
      customReminders: [good, good, { ...good, id: 'B!' }, { ...good, id: 'c', text: '' }, { ...good, id: 'd', time: '25:00' }],
    })
    expect(result.customReminders).toEqual([{ ...good, text: 'Hi' }])
    expect(normalizeCompanionSettings({ customReminders: many }).customReminders).toHaveLength(20)
  })
})
