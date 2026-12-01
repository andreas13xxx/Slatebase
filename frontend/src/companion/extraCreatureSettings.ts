/**
 * Settings of a side creature: the main creature's look and speed, none of its duties.
 *
 * @module companion/extraCreatureSettings
 */

import type { CompanionSettings } from '../api'

/** Derives the settings of a side creature from the main creature's settings. */
export function extraCreatureSettings(main: CompanionSettings, creature: string): CompanionSettings {
  return {
    ...main,
    creature,
    reminders: {
      ...main.reminders,
      break: { ...main.reminders.break, enabled: false },
      stretch: { ...main.reminders.stretch, enabled: false },
      daily: { ...main.reminders.daily, enabled: false },
    },
    wordGoal: { ...main.wordGoal, enabled: false },
    customReminders: [],
    taskReminder: { ...main.taskReminder, enabled: false },
    noteOfDay: { ...main.noteOfDay, enabled: false },
    sound: { ...main.sound, enabled: false },
    care: { enabled: false },
    extraCreatures: [],
  }
}
