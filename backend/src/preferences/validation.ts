/**
 * Zod validation schemas for preferences API input.
 */

import { z } from 'zod'
import { DEFAULT_COMPANION_SETTINGS } from './types.js'

/** Schema for a single recent file entry. */
const recentFileEntrySchema = z.object({
  vaultId: z.string().min(1).max(64),
  path: z.string().min(1).max(1024),
  timestamp: z.string().min(1).max(64),
})

/** Schema for saving recent files. */
export const saveRecentFilesSchema = z.object({
  entries: z.array(recentFileEntrySchema).max(20),
})

/** Schema for a single favorite entry. */
const favoriteEntrySchema = z.object({
  id: z.string().min(1).max(128).optional(),
  vaultId: z.string().min(1).max(64),
  // Empty string is valid for type='search' (no file target).
  path: z.string().max(1024),
  addedAt: z.string().min(1).max(64),
  order: z.number().int().min(0).optional(),
  label: z.string().max(100).optional(),
  type: z.enum(['file', 'heading', 'block', 'search']).optional(),
  heading: z.string().max(500).optional(),
  blockId: z.string().max(128).optional(),
  searchQuery: z.string().max(1024).optional(),
  searchCaseSensitive: z.boolean().optional(),
  searchRegex: z.boolean().optional(),
})

/** Schema for saving favorites. */
export const saveFavoritesSchema = z.object({
  entries: z.array(favoriteEntrySchema).max(500),
})

// ─── UI Settings ─────────────────────────────────────────────────────────────

/** Bounded string→boolean map, used for status bar item visibility. */
const booleanMapSchema = z.record(z.string().max(128), z.boolean())

/** Bounded string→string map, used for toolbar entry colours. */
const colorMapSchema = z.record(z.string().max(256), z.string().max(64))

/** Toolbar preferences. Entry ids include `plugin:<id>:<title>` ribbon icons. */
const toolbarSettingsSchema = z.object({
  visible: z.boolean(),
  position: z.enum(['left', 'right']),
  order: z.array(z.string().max(256)).max(200),
  hidden: z.array(z.string().max(256)).max(200),
  colors: colorMapSchema,
}).partial()

/**
 * Account-wide UI settings. Every field is optional: a single control saves
 * only what it changed, so two controls cannot overwrite each other's value.
 */
export const saveUiSettingsSchema = z.object({
  statusBarVisible: z.boolean().optional(),
  statusBarItems: booleanMapSchema.optional(),
  explorerFollowActiveFile: z.boolean().optional(),
  toolbar: toolbarSettingsSchema.optional(),
})

// ─── Per-Vault Settings ──────────────────────────────────────────────────────

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

/** Companion name: trimmed, 1–30 characters, no control characters. */
const companionNameSchema = z.string().trim().min(1).max(30).refine((v) => !/\p{Cc}/u.test(v))

/** Built-in creature ids, or `custom-<id>` for one the vault brings (`.obsidian/companion/<id>/`). */
const companionCreatureSchema = z.string().regex(/^(cat|ghost|dog|owl|axolotl|custom-[a-z0-9-]{1,32})$/)

const customReminderSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,32}$/),
  text: z.string().trim().min(1).max(120).refine((v) => !/\p{Cc}/u.test(v)),
  time: timeOfDaySchema,
  repeat: z.enum(['daily', 'weekdays', 'once']),
  enabled: z.boolean(),
})

/**
 * Companion settings. Every field falls back to its default, so a stored value
 * from an older version (or a missing field) still parses. The object is
 * written as a whole: the client always sends the full value.
 */
export const companionSettingsSchema = z.object({
  enabled: z.boolean().default(DEFAULT_COMPANION_SETTINGS.enabled),
  creature: companionCreatureSchema.default(DEFAULT_COMPANION_SETTINGS.creature),
  name: companionNameSchema.default(DEFAULT_COMPANION_SETTINGS.name),
  size: z.enum(['small', 'medium', 'large']).default(DEFAULT_COMPANION_SETTINGS.size),
  speed: z.enum(['slow', 'normal', 'fast']).default(DEFAULT_COMPANION_SETTINGS.speed),
  whileTyping: z.enum(['hide', 'shrink', 'none']).default(DEFAULT_COMPANION_SETTINGS.whileTyping),
  followPointer: z.boolean().default(DEFAULT_COMPANION_SETTINGS.followPointer),
  reminders: z.object({
    break: z.object({
      enabled: z.boolean().default(true),
      everyMinutes: z.number().int().min(10).max(180).default(50),
    }).default(DEFAULT_COMPANION_SETTINGS.reminders.break),
    stretch: z.object({
      enabled: z.boolean().default(true),
      disabledExercises: z.array(z.string().max(32)).max(40).default([]),
    }).default(DEFAULT_COMPANION_SETTINGS.reminders.stretch),
    daily: z.object({
      enabled: z.boolean().default(true),
      time: timeOfDaySchema.default('10:00'),
    }).default(DEFAULT_COMPANION_SETTINGS.reminders.daily),
    snoozeMinutes: z.number().int().min(1).max(60).default(10),
    quietHours: z.object({
      enabled: z.boolean().default(true),
      from: timeOfDaySchema.default('22:00'),
      to: timeOfDaySchema.default('07:00'),
    }).default(DEFAULT_COMPANION_SETTINGS.reminders.quietHours),
  }).default(DEFAULT_COMPANION_SETTINGS.reminders),
  wordGoal: z.object({
    enabled: z.boolean().default(false),
    perDay: z.number().int().min(1).max(100000).default(500),
    show: z.enum(['never', 'onClick', 'bubble']).default('bubble'),
  }).default(DEFAULT_COMPANION_SETTINGS.wordGoal),
  customReminders: z.array(customReminderSchema).max(20).default([]),
  taskReminder: z.object({
    enabled: z.boolean().default(false),
    time: timeOfDaySchema.default('09:30'),
  }).default(DEFAULT_COMPANION_SETTINGS.taskReminder),
  focus: z.object({
    workMinutes: z.number().int().min(5).max(120).default(25),
    breakMinutes: z.number().int().min(1).max(60).default(5),
  }).default(DEFAULT_COMPANION_SETTINGS.focus),
  noteOfDay: z.object({
    enabled: z.boolean().default(false),
    time: timeOfDaySchema.default('09:00'),
  }).default(DEFAULT_COMPANION_SETTINGS.noteOfDay),
  sound: z.object({
    enabled: z.boolean().default(false),
    volume: z.number().min(0).max(1).default(0.4),
  }).default(DEFAULT_COMPANION_SETTINGS.sound),
  care: z.object({ enabled: z.boolean().default(true) }).default(DEFAULT_COMPANION_SETTINGS.care),
  extraCreatures: z.array(companionCreatureSchema).max(2).default([]),
  progress: z.object({
    lastDay: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(''),
    streak: z.number().int().min(0).max(100000).default(0),
    bestStreak: z.number().int().min(0).max(100000).default(0),
    totalWords: z.number().int().min(0).max(1_000_000_000).default(0),
    goalDays: z.number().int().min(0).max(100000).default(0),
    mood: z.number().int().min(0).max(100).default(60),
    moodDay: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(''),
    badges: z.array(z.string().regex(/^[a-z0-9]{1,24}$/)).max(32).default([]),
  }).default(DEFAULT_COMPANION_SETTINGS.progress),
  doneToday: z.object({
    date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/).default(''),
    keys: z.array(z.string().regex(/^[a-z0-9:-]{1,40}$/)).max(60).default([]),
  }).default(DEFAULT_COMPANION_SETTINGS.doneToday),
})

/**
 * Client-owned JSON blobs (graph config, panel layouts). Validated for size
 * and type only — the server has no stake in their shape, and duplicating the
 * client's schema here would mean every new panel field needs a backend change.
 */
const opaqueBlobSchema = z.record(z.string().max(128), z.unknown()).nullable()

/** Per-user, per-vault settings. Partial for the same reason as UI settings. */
export const saveVaultSettingsSchema = z.object({
  spellcheckLanguage: z.string().max(16).optional(),
  transcriptionLanguage: z.string().max(16).optional(),
  saveAudioAttachment: z.boolean().optional(),
  zoom: z.number().min(0.5).max(2).optional(),
  graph: opaqueBlobSchema.optional(),
  sidebarPanel: opaqueBlobSchema.optional(),
  contextPanel: opaqueBlobSchema.optional(),
  activityRange: z.string().max(16).nullable().optional(),
  webEmbedEnabled: z.boolean().optional(),
  explorerSearchFilter: z.boolean().optional(),
  hiddenCalendars: z.array(z.string().max(512)).max(200).optional(),
  companion: companionSettingsSchema.optional(),
})
