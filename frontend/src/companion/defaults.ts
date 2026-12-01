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
import { emptyProgress, normalizeProgress } from './badges'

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
  customReminders: [],
  taskReminder: { enabled: false, time: '09:30' },
  focus: { workMinutes: 25, breakMinutes: 5 },
  noteOfDay: { enabled: false, time: '09:00' },
  sound: { enabled: false, volume: 0.4 },
  care: { enabled: true },
  extraCreatures: [],
  progress: emptyProgress(),
  doneToday: { date: '', keys: [] },
}

/** Most own reminders a vault may have. */
export const MAX_CUSTOM_REMINDERS = 20
/** Longest text of an own reminder. */
export const CUSTOM_REMINDER_TEXT_MAX = 120
/** Most further creatures next to the main one. */
export const MAX_EXTRA_CREATURES = 2

/** A built-in creature id. */
export type BuiltinCreature = (typeof COMPANION_CREATURES)[number]

const CREATURE_ID = /^(cat|ghost|dog|owl|axolotl|custom-[a-z0-9-]{1,32})$/
const REMINDER_ID = /^[a-z0-9-]{1,32}$/

/** Whether `value` names a creature the settings accept. */
export function isCreatureId(value: unknown): value is string {
  return typeof value === 'string' && CREATURE_ID.test(value)
}

function normalizeDoneToday(value: unknown): CompanionSettings['doneToday'] {
  if (!isRecord(value)) return { date: '', keys: [] }
  const date = typeof value['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value['date']) ? value['date'] : ''
  const keys = Array.isArray(value['keys'])
    ? Array.from(new Set(value['keys'].filter((k): k is string => typeof k === 'string' && /^[a-z0-9:-]{1,40}$/.test(k)))).slice(0, 60)
    : []
  return date === '' ? { date: '', keys: [] } : { date, keys }
}

function normalizeCustomReminders(value: unknown): CompanionSettings['customReminders'] {
  if (!Array.isArray(value)) return []
  const out: CompanionSettings['customReminders'] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (out.length >= MAX_CUSTOM_REMINDERS) break
    if (!isRecord(item)) continue
    const id = item['id']
    const text = typeof item['text'] === 'string' ? item['text'].trim() : ''
    const at = item['time']
    if (typeof id !== 'string' || !REMINDER_ID.test(id) || seen.has(id)) continue
    if (text === '' || text.length > CUSTOM_REMINDER_TEXT_MAX || /\p{Cc}/u.test(text)) continue
    if (typeof at !== 'string' || !TIME_OF_DAY.test(at)) continue
    seen.add(id)
    out.push({
      id,
      text,
      time: at,
      repeat: pick(item['repeat'], ['daily', 'weekdays', 'once'] as const, 'daily'),
      enabled: bool(item['enabled'], true),
    })
  }
  return out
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
  const task = isRecord(raw['taskReminder']) ? raw['taskReminder'] : {}
  const focus = isRecord(raw['focus']) ? raw['focus'] : {}
  const day = isRecord(raw['noteOfDay']) ? raw['noteOfDay'] : {}
  const sound = isRecord(raw['sound']) ? raw['sound'] : {}
  const care = isRecord(raw['care']) ? raw['care'] : {}

  return {
    enabled: bool(raw['enabled'], d.enabled),
    creature: isCreatureId(raw['creature']) ? raw['creature'] : d.creature,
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
    customReminders: normalizeCustomReminders(raw['customReminders']),
    taskReminder: {
      enabled: bool(task['enabled'], d.taskReminder.enabled),
      time: time(task['time'], d.taskReminder.time),
    },
    focus: {
      workMinutes: int(focus['workMinutes'], 5, 120, d.focus.workMinutes),
      breakMinutes: int(focus['breakMinutes'], 1, 60, d.focus.breakMinutes),
    },
    noteOfDay: {
      enabled: bool(day['enabled'], d.noteOfDay.enabled),
      time: time(day['time'], d.noteOfDay.time),
    },
    sound: {
      enabled: bool(sound['enabled'], d.sound.enabled),
      volume:
        typeof sound['volume'] === 'number' && sound['volume'] >= 0 && sound['volume'] <= 1
          ? sound['volume']
          : d.sound.volume,
    },
    care: { enabled: bool(care['enabled'], d.care.enabled) },
    extraCreatures: Array.isArray(raw['extraCreatures'])
      ? Array.from(new Set(raw['extraCreatures'].filter(isCreatureId))).slice(0, MAX_EXTRA_CREATURES)
      : [],
    progress: normalizeProgress(raw['progress']),
    doneToday: normalizeDoneToday(raw['doneToday']),
  }
}
