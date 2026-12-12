import { usableDailyNoteFormat } from '../../state/dailyNoteFormat'

/** The vault settings that feed Obsidian's core "Daily notes" options. */
export interface DailyNotesConfigSource {
  dailyNotesDirectory?: string | null
  dailyNoteTemplate?: string | null
  dailyNoteFormat?: string | null
}

/**
 * Fills the `options` object of the `daily-notes` internal-plugin stub the way
 * real Obsidian does: a key exists only when the user configured it, otherwise
 * `options` stays empty. Plugins such as Periodic Notes treat any present key as
 * "the user has daily-note settings" and migrate them, so inventing defaults
 * sends them down a path that needs data a fresh install does not have.
 */
export function applyDailyNotesOptions(
  options: Record<string, string>,
  config: DailyNotesConfigSource,
): void {
  const setOrClear = (key: string, value: string | null | undefined): void => {
    if (value) options[key] = value
    else delete options[key]
  }
  setOrClear('folder', config.dailyNotesDirectory)
  setOrClear('template', config.dailyNoteTemplate)
  const rawFormat = config.dailyNoteFormat?.trim()
  setOrClear('format', rawFormat ? usableDailyNoteFormat(rawFormat) : null)
}
