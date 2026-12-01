/**
 * Defaults and tolerant parsing of the companion settings.
 *
 * Mirrors the backend's `DEFAULT_COMPANION_SETTINGS`. The server stores the
 * object as a whole; `normalizeCompanionSettings` fills in whatever a value from
 * an older version or a hand-edited cache lacks, so consumers never see a hole.
 *
 * @module companion/defaults
 */

import type { CompanionSettings } from '../api'

/** Creatures the user can pick. */
export const COMPANION_CREATURES = ['cat', 'ghost', 'dog', 'owl', 'axolotl'] as const

/** Longest creature name the settings accept. */
export const COMPANION_NAME_MAX_LENGTH = 30

/** Name a creature has until the user picks another one. */
export const DEFAULT_COMPANION_NAME = 'Slay'

/** The companion is on by default and called "Slay". */
export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  enabled: true,
  creature: 'cat',
  name: DEFAULT_COMPANION_NAME,
  size: 'medium',
  speed: 'normal',
  whileTyping: 'shrink',
  followPointer: true,
  reminders: {
    break: { enabled: true, everyMinutes: 50 },
    stretch: { enabled: true, disabledExercises: [] },
    daily: { enabled: true, time: '10:00' },
    snoozeMinutes: 10,
    quietHours: { enabled: true, from: '22:00', to: '07:00' },
  },
  wordGoal: { enabled: false, perDay: 500, show: 'bubble' },
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : fallback
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function int(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : fallback
}

function time(value: unknown, fallback: string): string {
  return typeof value === 'string' && TIME_OF_DAY.test(value) ? value : fallback
}

/**
 * Cleans a name the way the server does: trims, drops control characters and
 * falls back to the default when nothing usable is left.
 */
export function sanitizeCompanionName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_COMPANION_NAME
  const withoutControls = Array.from(value).filter((ch) => {
    const code = ch.codePointAt(0) ?? 0
    return code > 0x1f && (code < 0x7f || code > 0x9f)
  }).join('')
  const cleaned = withoutControls.trim().slice(0, COMPANION_NAME_MAX_LENGTH).trim()
  return cleaned === '' ? DEFAULT_COMPANION_NAME : cleaned
}

/** Turns any stored value into a complete, valid `CompanionSettings`. */
export function normalizeCompanionSettings(raw: unknown): CompanionSettings {
  const d = DEFAULT_COMPANION_SETTINGS
  if (!isRecord(raw)) return structuredClone(d)

  const reminders = isRecord(raw['reminders']) ? raw['reminders'] : {}
  const brk = isRecord(reminders['break']) ? reminders['break'] : {}
  const stretch = isRecord(reminders['stretch']) ? reminders['stretch'] : {}
  const daily = isRecord(reminders['daily']) ? reminders['daily'] : {}
  const quiet = isRecord(reminders['quietHours']) ? reminders['quietHours'] : {}
  const goal = isRecord(raw['wordGoal']) ? raw['wordGoal'] : {}

  return {
    enabled: bool(raw['enabled'], d.enabled),
    creature: pick(raw['creature'], COMPANION_CREATURES, d.creature),
    name: raw['name'] === undefined ? d.name : sanitizeCompanionName(raw['name']),
    size: pick(raw['size'], ['small', 'medium', 'large'] as const, d.size),
    speed: pick(raw['speed'], ['slow', 'normal', 'fast'] as const, d.speed),
    whileTyping: pick(raw['whileTyping'], ['hide', 'shrink', 'none'] as const, d.whileTyping),
    followPointer: bool(raw['followPointer'], d.followPointer),
    reminders: {
      break: {
        enabled: bool(brk['enabled'], d.reminders.break.enabled),
        everyMinutes: int(brk['everyMinutes'], 10, 180, d.reminders.break.everyMinutes),
      },
      stretch: {
        enabled: bool(stretch['enabled'], d.reminders.stretch.enabled),
        disabledExercises: Array.isArray(stretch['disabledExercises'])
          ? stretch['disabledExercises'].filter((v): v is string => typeof v === 'string' && v.length <= 32).slice(0, 40)
          : [],
      },
      daily: {
        enabled: bool(daily['enabled'], d.reminders.daily.enabled),
        time: time(daily['time'], d.reminders.daily.time),
      },
      snoozeMinutes: int(reminders['snoozeMinutes'], 1, 60, d.reminders.snoozeMinutes),
      quietHours: {
        enabled: bool(quiet['enabled'], d.reminders.quietHours.enabled),
        from: time(quiet['from'], d.reminders.quietHours.from),
        to: time(quiet['to'], d.reminders.quietHours.to),
      },
    },
    wordGoal: {
      enabled: bool(goal['enabled'], d.wordGoal.enabled),
      perDay: int(goal['perDay'], 1, 100000, d.wordGoal.perDay),
      show: pick(goal['show'], ['never', 'onClick', 'bubble'] as const, d.wordGoal.show),
    },
  }
}
