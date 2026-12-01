import { describe, expect, it } from 'vitest'
import { mergeCompanionSettings } from '../hooks/useCompanionSettings'
import {
  DEFAULT_COMPANION_SETTINGS,
  normalizeCompanionSettings,
  sanitizeCompanionName,
} from './defaults'

describe('companion defaults', () => {
  it('is on by default and called Slay', () => {
    expect(DEFAULT_COMPANION_SETTINGS.enabled).toBe(true)
    expect(DEFAULT_COMPANION_SETTINGS.name).toBe('Slay')
  })

  it('falls back to defaults for anything that is not an object', () => {
    for (const raw of [null, undefined, 'x', 3, []]) {
      expect(normalizeCompanionSettings(raw)).toEqual(DEFAULT_COMPANION_SETTINGS)
    }
  })

  it('does not hand out the shared default object', () => {
    const a = normalizeCompanionSettings(undefined)
    a.reminders.stretch.disabledExercises.push('eyes')
    expect(DEFAULT_COMPANION_SETTINGS.reminders.stretch.disabledExercises).toEqual([])
  })

  it('keeps valid values and repairs invalid ones one by one', () => {
    const s = normalizeCompanionSettings({
      creature: 'ghost',
      size: 'huge',
      speed: 'fast',
      reminders: { break: { everyMinutes: 5 }, daily: { time: '25:99' }, snoozeMinutes: 15 },
      wordGoal: { enabled: true, perDay: 750 },
    })
    expect(s.creature).toBe('ghost')
    expect(s.size).toBe('medium')
    expect(s.speed).toBe('fast')
    expect(s.reminders.break.everyMinutes).toBe(50)
    expect(s.reminders.daily.time).toBe('10:00')
    expect(s.reminders.snoozeMinutes).toBe(15)
    expect(s.wordGoal).toMatchObject({ enabled: true, perDay: 750 })
  })

  describe('name', () => {
    it('trims, strips control characters and limits the length', () => {
      expect(sanitizeCompanionName('  Mimi\u0007 ')).toBe('Mimi')
      expect(sanitizeCompanionName('x'.repeat(50))).toHaveLength(30)
    })
    it('falls back to Slay when nothing is left', () => {
      expect(sanitizeCompanionName('   ')).toBe('Slay')
      expect(sanitizeCompanionName(42)).toBe('Slay')
    })
  })

  describe('mergeCompanionSettings', () => {
    it('changes one nested field and keeps its siblings', () => {
      const merged = mergeCompanionSettings(DEFAULT_COMPANION_SETTINGS, { reminders: { break: { everyMinutes: 30 } } })
      expect(merged.reminders.break).toEqual({ enabled: true, everyMinutes: 30 })
      expect(merged.reminders.stretch).toEqual(DEFAULT_COMPANION_SETTINGS.reminders.stretch)
    })
    it('normalizes the result', () => {
      expect(mergeCompanionSettings(DEFAULT_COMPANION_SETTINGS, { name: '' }).name).toBe('Slay')
    })
  })
})
