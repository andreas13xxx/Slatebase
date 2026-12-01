import { describe, expect, it } from 'vitest'
import { companionSettingsSchema, saveVaultSettingsSchema } from './validation.js'
import { DEFAULT_COMPANION_SETTINGS } from './types.js'

describe('companionSettingsSchema', () => {
  it('fills every missing field with its default', () => {
    expect(companionSettingsSchema.parse({})).toEqual(DEFAULT_COMPANION_SETTINGS)
  })

  it('accepts a full valid value', () => {
    const value = {
      ...DEFAULT_COMPANION_SETTINGS,
      name: 'Mimi',
      creature: 'ghost' as const,
      reminders: {
        ...DEFAULT_COMPANION_SETTINGS.reminders,
        break: { enabled: true, everyMinutes: 25 },
        daily: { enabled: true, time: '08:30' },
      },
      wordGoal: { enabled: true, perDay: 1000, show: 'onClick' as const },
    }
    expect(companionSettingsSchema.parse(value)).toEqual(value)
  })

  it('trims the name and rejects empty, too long and control characters', () => {
    expect(companionSettingsSchema.parse({ name: '  Mimi  ' }).name).toBe('Mimi')
    expect(companionSettingsSchema.safeParse({ name: '   ' }).success).toBe(false)
    expect(companionSettingsSchema.safeParse({ name: 'x'.repeat(31) }).success).toBe(false)
    expect(companionSettingsSchema.safeParse({ name: 'a\u0007b' }).success).toBe(false)
  })

  it.each([
    [{ creature: 'dragon' }],
    [{ size: 'huge' }],
    [{ speed: 'warp' }],
    [{ whileTyping: 'dance' }],
    [{ reminders: { break: { everyMinutes: 9 } } }],
    [{ reminders: { break: { everyMinutes: 181 } } }],
    [{ reminders: { snoozeMinutes: 0 } }],
    [{ reminders: { daily: { time: '24:00' } } }],
    [{ reminders: { quietHours: { from: '9:00' } } }],
    [{ wordGoal: { perDay: 0 } }],
    [{ wordGoal: { show: 'always' } }],
  ])('rejects an out-of-range value %j', (value) => {
    expect(companionSettingsSchema.safeParse(value).success).toBe(false)
  })

  it('drops unknown fields', () => {
    const parsed = companionSettingsSchema.parse({ surprise: true }) as Record<string, unknown>
    expect(parsed['surprise']).toBeUndefined()
  })
})

describe('saveVaultSettingsSchema companion field', () => {
  it('lets the companion field through to the route handler', () => {
    const result = saveVaultSettingsSchema.safeParse({ companion: { name: 'Mimi' } })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.companion?.name).toBe('Mimi')
  })

  it('stays optional so other controls can save without it', () => {
    const result = saveVaultSettingsSchema.safeParse({ zoom: 1.2 })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.companion).toBeUndefined()
  })

  it('rejects an invalid companion', () => {
    expect(saveVaultSettingsSchema.safeParse({ companion: { creature: 'dragon' } }).success).toBe(false)
  })
})
