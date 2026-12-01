import { describe, expect, it } from 'vitest'
import { companionSettingsSchema } from './validation.js'

const reminder = { id: 'r1', text: 'Water the plants', time: '10:00', repeat: 'daily', enabled: true }

describe('companionSettingsSchema optional features', () => {
  it('accepts all new creatures and a custom one', () => {
    for (const creature of ['dog', 'owl', 'axolotl', 'custom-my-fox']) {
      expect(companionSettingsSchema.parse({ creature }).creature).toBe(creature)
    }
    expect(companionSettingsSchema.safeParse({ creature: 'custom-' }).success).toBe(false)
    expect(companionSettingsSchema.safeParse({ creature: 'custom-../x' }).success).toBe(false)
  })

  it('accepts own reminders and caps them at 20', () => {
    expect(companionSettingsSchema.parse({ customReminders: [reminder] }).customReminders).toEqual([reminder])
    const many = Array.from({ length: 21 }, (_, i) => ({ ...reminder, id: `r${i}` }))
    expect(companionSettingsSchema.safeParse({ customReminders: many }).success).toBe(false)
  })

  it.each([
    [{ customReminders: [{ ...reminder, text: '' }] }],
    [{ customReminders: [{ ...reminder, text: 'x'.repeat(121) }] }],
    [{ customReminders: [{ ...reminder, text: 'a\u0007b' }] }],
    [{ customReminders: [{ ...reminder, time: '24:00' }] }],
    [{ customReminders: [{ ...reminder, repeat: 'hourly' }] }],
    [{ customReminders: [{ ...reminder, id: 'Bad Id' }] }],
    [{ focus: { workMinutes: 4 } }],
    [{ focus: { breakMinutes: 61 } }],
    [{ sound: { volume: 1.5 } }],
    [{ noteOfDay: { time: '9:00' } }],
    [{ taskReminder: { time: '99:99' } }],
    [{ extraCreatures: ['cat', 'dog', 'owl'] }],
    [{ extraCreatures: ['dragon'] }],
    [{ doneToday: { date: 'today', keys: [] } }],
    [{ doneToday: { date: '2026-06-10', keys: ['Bad Key'] } }],
    [{ doneToday: { date: '2026-06-10', keys: Array.from({ length: 61 }, (_, i) => `k${i}`) } }],
    [{ progress: { mood: 101 } }],
    [{ progress: { badges: ['NOT OK'] } }],
  ])('rejects %j', (value) => {
    expect(companionSettingsSchema.safeParse(value).success).toBe(false)
  })
})
