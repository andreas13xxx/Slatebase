import { describe, it, expect } from 'vitest'
import { applyDailyNotesOptions } from './daily-notes-options'

describe('applyDailyNotesOptions', () => {
  it('leaves options empty when nothing is configured', () => {
    const options: Record<string, string> = {}
    applyDailyNotesOptions(options, { dailyNotesDirectory: '', dailyNoteTemplate: '', dailyNoteFormat: null })
    expect(options).toEqual({})
  })

  it('sets only the configured keys', () => {
    const options: Record<string, string> = {}
    applyDailyNotesOptions(options, { dailyNotesDirectory: 'Daily', dailyNoteTemplate: null, dailyNoteFormat: ' DD.MM.YYYY ' })
    expect(options).toEqual({ folder: 'Daily', format: 'DD.MM.YYYY' })
  })

  it('removes keys that are no longer configured', () => {
    const options: Record<string, string> = { folder: 'Old', template: 'T', format: 'YYYY' }
    applyDailyNotesOptions(options, { dailyNotesDirectory: '', dailyNoteTemplate: '', dailyNoteFormat: '' })
    expect(options).toEqual({})
  })
})
