/**
 * Companion settings of the active vault, thin wrapper over `vaultSettingsStore`
 * (per user *and* vault, like the git-sync and mail-import configuration it
 * sits next to in the settings panel).
 *
 * The object is written as a whole: `updateCompanionSettings` merges a partial
 * change over the current value and sends the complete, normalized result.
 *
 * @module hooks/useCompanionSettings
 */

import { useCallback } from 'react'
import type { CompanionSettings } from '../api'
import { getVaultSettings, updateVaultSettings, useVaultSetting } from '../state/vaultSettingsStore'
import { DEFAULT_COMPANION_SETTINGS, normalizeCompanionSettings } from '../companion/defaults'

/** A partial change; nested groups (reminders, wordGoal) may be partial too. */
export interface CompanionSettingsChange {
  enabled?: boolean
  creature?: CompanionSettings['creature']
  name?: string
  size?: CompanionSettings['size']
  speed?: CompanionSettings['speed']
  whileTyping?: CompanionSettings['whileTyping']
  followPointer?: boolean
  reminders?: {
    break?: Partial<CompanionSettings['reminders']['break']>
    stretch?: Partial<CompanionSettings['reminders']['stretch']>
    daily?: Partial<CompanionSettings['reminders']['daily']>
    snoozeMinutes?: number
    quietHours?: Partial<CompanionSettings['reminders']['quietHours']>
  }
  wordGoal?: Partial<CompanionSettings['wordGoal']>
  /** The whole list; the caller edits it. */
  customReminders?: CompanionSettings['customReminders']
  taskReminder?: Partial<CompanionSettings['taskReminder']>
  focus?: Partial<CompanionSettings['focus']>
  noteOfDay?: Partial<CompanionSettings['noteOfDay']>
  sound?: Partial<CompanionSettings['sound']>
  care?: Partial<CompanionSettings['care']>
  extraCreatures?: string[]
  progress?: CompanionSettings['progress']
  doneToday?: CompanionSettings['doneToday']
}

/** Merges a change over `current` and normalizes the result. */
export function mergeCompanionSettings(
  current: CompanionSettings,
  change: CompanionSettingsChange,
): CompanionSettings {
  const { reminders, wordGoal, taskReminder, focus, noteOfDay, sound, care, ...flat } = change
  return normalizeCompanionSettings({
    ...current,
    ...flat,
    reminders: {
      ...current.reminders,
      ...reminders,
      break: { ...current.reminders.break, ...reminders?.break },
      stretch: { ...current.reminders.stretch, ...reminders?.stretch },
      daily: { ...current.reminders.daily, ...reminders?.daily },
      quietHours: { ...current.reminders.quietHours, ...reminders?.quietHours },
    },
    wordGoal: { ...current.wordGoal, ...wordGoal },
    taskReminder: { ...current.taskReminder, ...taskReminder },
    focus: { ...current.focus, ...focus },
    noteOfDay: { ...current.noteOfDay, ...noteOfDay },
    sound: { ...current.sound, ...sound },
    care: { ...current.care, ...care },
  })
}

/** Applies a partial change to the active vault's companion settings. */
export function updateCompanionSettings(change: CompanionSettingsChange): void {
  updateVaultSettings({ companion: mergeCompanionSettings(getVaultSettings().companion, change) })
}

/** Restores the defaults. */
export function resetCompanionSettings(): void {
  const { progress, doneToday } = getVaultSettings().companion
  // Resetting the settings must not wipe streaks, badges, mood or what was handled today.
  updateVaultSettings({ companion: { ...structuredClone(DEFAULT_COMPANION_SETTINGS), progress, doneToday } })
}

/** Current companion settings plus the updater. */
export function useCompanionSettings(): {
  settings: CompanionSettings
  update: (change: CompanionSettingsChange) => void
  reset: () => void
} {
  const settings = useVaultSetting('companion')
  const update = useCallback((change: CompanionSettingsChange) => { updateCompanionSettings(change) }, [])
  const reset = useCallback(() => { resetCompanionSettings() }, [])
  return { settings, update, reset }
}
