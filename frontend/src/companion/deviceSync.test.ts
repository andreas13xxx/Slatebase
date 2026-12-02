import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPANION_SETTINGS, normalizeCompanionSettings } from './defaults'
import { ReminderScheduler } from './reminders'
import { extraCreatureSettings } from './extraCreatureSettings'
import { companionSay, onCompanionSay, SAY_MAX_LENGTH } from './companionBridge'

const at = (h: number, m: number, day = 10): number => new Date(2026, 5, day, h, m).getTime()
const custom = { id: 'a', text: 'Water', time: '09:00', repeat: 'daily' as const, enabled: true }

function scheduler(now = at(8, 0)): ReminderScheduler {
  const s = new ReminderScheduler(
    { ...DEFAULT_COMPANION_SETTINGS.reminders, daily: { enabled: true, time: '09:00' }, quietHours: { enabled: false, from: '22:00', to: '07:00' } },
    now,
  )
  s.setCustom([custom])
  return s
}

describe('handled today across devices', () => {
  it('skips an own reminder another device already handled', () => {
    const s = scheduler()
    s.setRemoteDone({ date: '2026-06-10', keys: ['custom:a'] }, at(10, 0))
    expect(s.pollCustom(at(10, 0))).toBeNull()
  })

  it('ignores a list of another day', () => {
    const s = scheduler()
    s.setRemoteDone({ date: '2026-06-09', keys: ['custom:a'] }, at(10, 0))
    expect(s.pollCustom(at(10, 0))?.id).toBe('a')
  })

  it('reports the keys it marks, once', () => {
    const s = scheduler()
    s.answerCustom('a', 'done', at(10, 0))
    expect(s.drainDoneKeys()).toEqual(['custom:a'])
    expect(s.drainDoneKeys()).toEqual([])
    expect(s.getDoneToday(at(10, 0))).toEqual({ date: '2026-06-10', keys: ['custom:a'] })
  })

  it('does not report a snooze: the other device may still show it', () => {
    const s = scheduler()
    s.answerCustom('a', 'snooze', at(10, 0))
    expect(s.drainDoneKeys()).toEqual([])
  })

  it('skips the daily reminder once another device handled it, and shows it again after a snooze', () => {
    const s = scheduler()
    s.setRemoteDone({ date: '2026-06-10', keys: ['daily'] }, at(10, 0))
    expect(s.poll(at(10, 0))).toBeNull()

    const own = scheduler()
    expect(own.poll(at(10, 0))).toBe('daily')
    own.snooze('daily', at(10, 0))
    expect(own.drainDoneKeys()).toEqual([])
    expect(own.poll(at(10, 11))).toBe('daily')
    own.done('daily', at(10, 12))
    expect(own.drainDoneKeys()).toEqual(['daily'])
  })

  it('uses up the once-a-day checks when another device had them', () => {
    const s = scheduler()
    s.setRemoteDone({ date: '2026-06-10', keys: ['tasks'] }, at(10, 0))
    expect(s.claimDaily('tasks', { enabled: true, time: '09:00' }, at(10, 0))).toBe(false)
    expect(s.claimDaily('noteOfDay', { enabled: true, time: '09:00' }, at(10, 0))).toBe(true)
    s.settleDaily('noteOfDay', true, at(10, 0))
    expect(s.drainDoneKeys()).toEqual(['noteOfDay'])
  })

  it('gives a claim back when the reminder could not be shown, so the day is not lost', () => {
    const s = scheduler()
    const cfg = { enabled: true, time: '09:00' }
    expect(s.claimDaily('tasks', cfg, at(10, 0))).toBe(true)
    expect(s.claimDaily('tasks', cfg, at(10, 1))).toBe(false)
    s.settleDaily('tasks', false, at(10, 1))
    expect(s.drainDoneKeys()).toEqual([])
    expect(s.claimDaily('tasks', cfg, at(10, 2))).toBe(true)
  })

  it('forgets yesterday at midnight', () => {
    const s = scheduler()
    s.answerCustom('a', 'done', at(10, 0))
    expect(s.getDoneToday(at(10, 0, 11)).keys).toEqual([])
  })
})

describe('doneToday settings', () => {
  it('keeps valid keys and drops the rest', () => {
    const result = normalizeCompanionSettings({ doneToday: { date: '2026-06-10', keys: ['daily', 'custom:a', 'BAD KEY', 5] } })
    expect(result.doneToday).toEqual({ date: '2026-06-10', keys: ['daily', 'custom:a'] })
    expect(normalizeCompanionSettings({ doneToday: { date: 'yesterday', keys: ['daily'] } }).doneToday).toEqual({ date: '', keys: [] })
  })
})

describe('side creatures', () => {
  it('keep the look but none of the duties', () => {
    const own = extraCreatureSettings({ ...DEFAULT_COMPANION_SETTINGS, customReminders: [custom], extraCreatures: ['dog'] }, 'dog')
    expect(own.creature).toBe('dog')
    expect(own.reminders.break.enabled).toBe(false)
    expect(own.reminders.daily.enabled).toBe(false)
    expect(own.customReminders).toEqual([])
    expect(own.care.enabled).toBe(false)
    expect(own.sound.enabled).toBe(false)
    expect(own.extraCreatures).toEqual([])
  })
})

describe('companionSay (plugin API)', () => {
  it('passes clean text to listeners and cuts it', () => {
    const heard: string[] = []
    const off = onCompanionSay((t) => heard.push(t))
    companionSay('  Hello\u0007 there  ')
    companionSay('x'.repeat(SAY_MAX_LENGTH + 50))
    companionSay('   ')
    companionSay(42)
    off()
    companionSay('nobody listens')
    expect(heard).toEqual(['Hello there', 'x'.repeat(SAY_MAX_LENGTH)])
  })
})
