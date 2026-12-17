/**
 * User preferences data models.
 * Persisted per-user as JSON files in `data/users/<userId>-preferences.json`.
 */

// ─── Recent Files ────────────────────────────────────────────────────────────

/** A single recent file entry. */
export interface RecentFileEntry {
  vaultId: string
  path: string
  /** ISO 8601 timestamp of when the file was last opened. */
  timestamp: string
}

// ─── Favorites ───────────────────────────────────────────────────────────────

/** Discriminates what a favorite entry points at. Absent means 'file' (legacy entries). */
export type BookmarkType = 'file' | 'heading' | 'block' | 'search'

/**
 * A single favorite entry.
 * Optional fields are typed `| undefined` (not just `?:`) because this interface
 * must structurally accept the Zod-inferred output of `favoriteEntrySchema`'s
 * `.optional()` fields under the project's `exactOptionalPropertyTypes: true`.
 */
export interface FavoriteEntry {
  /** Unique per entry. Absent on legacy entries the client hasn't migrated yet. */
  id?: string | undefined
  vaultId: string
  /** Empty string for type='search' (no file target). */
  path: string
  /** ISO 8601 timestamp of when the file was favorited. */
  addedAt: string
  /** Ascending sort position. Absent on legacy entries the client hasn't migrated yet. */
  order?: number | undefined
  /** Optional user-chosen display name overriding the filename/default label. */
  label?: string | undefined
  /** Defaults to 'file' when absent (legacy entries). */
  type?: BookmarkType | undefined
  /** Only for type='heading': the heading text. */
  heading?: string | undefined
  /** Only for type='block': the block ID (without leading ^). */
  blockId?: string | undefined
  /** Only for type='search': the search query. */
  searchQuery?: string | undefined
  /** Only for type='search'. */
  searchCaseSensitive?: boolean | undefined
  /** Only for type='search'. */
  searchRegex?: boolean | undefined
}

// ─── UI Settings ─────────────────────────────────────────────────────────────

/**
 * Account-wide UI settings — everything under Einstellungen → Darstellung.
 *
 * These were device-local `localStorage` values, which meant "my settings"
 * silently differed per browser. They are stored here so they follow the
 * account.
 *
 * The shape is deliberately open (`Record<string, unknown>` for the toolbar's
 * per-entry maps) only where the client owns the vocabulary — plugin ribbon
 * icon ids cannot be enumerated server-side.
 */
export interface UserUiSettings {
  /** Whether the bottom status bar is rendered. */
  statusBarVisible: boolean
  /** Visibility per built-in status bar item, keyed by item id. */
  statusBarItems: Record<string, boolean>
  /** Whether the file explorer auto-reveals the active tab's file. */
  explorerFollowActiveFile: boolean
  /** Toolbar preferences: visibility, docking side, order, hidden ids, colors. */
  toolbar: {
    visible: boolean
    position: 'left' | 'right'
    order: string[]
    hidden: string[]
    colors: Record<string, string>
  }
}

/** Defaults applied when a user has never changed a UI setting. */
export const DEFAULT_UI_SETTINGS: UserUiSettings = {
  statusBarVisible: true,
  statusBarItems: {},
  explorerFollowActiveFile: false,
  toolbar: {
    visible: true,
    position: 'left',
    order: [],
    // The client mirrors this list in `toolbarStore.DEFAULT_TOOLBAR_PREFS`.
    hidden: [],
    colors: {},
  },
}

// ─── Per-Vault Settings ──────────────────────────────────────────────────────

/**
 * Settings scoped to one user *and* one vault. Personal preferences like the spellcheck
 * dictionary or a panel layout belong to the person, not to everyone who can open the
 * vault — but they are worth remembering per vault, because a German notebook and an
 * English one want different answers.
 *
 * Settings Obsidian keeps in the vault (`app.json`: line numbers, readable line length,
 * whether spellcheck runs) are not here: where a vault setting exists there is no per-user
 * copy of it.
 *
 * Not exposed in the settings panel by design: these are reached through the
 * editor context menu, the toolbar context menu and the command palette.
 */
export interface CompanionSettings {
  /** Personal switch; the server-wide feature toggle `companion` gates it as well. */
  enabled: boolean
  /** Creature id; the client owns the sprite sets (see `frontend/src/companion/creatures`). */
  creature: string
  /** Display name shown in speech bubbles (1–30 characters). */
  name: string
  size: 'small' | 'medium' | 'large'
  speed: 'slow' | 'normal' | 'fast'
  /** What the creature does while the user types. */
  whileTyping: 'hide' | 'shrink' | 'none'
  /** Whether the creature may chase the mouse pointer. */
  followPointer: boolean
  reminders: {
    break: { enabled: boolean; everyMinutes: number }
    stretch: { enabled: boolean; disabledExercises: string[] }
    daily: { enabled: boolean; time: string }
    snoozeMinutes: number
    quietHours: { enabled: boolean; from: string; to: string }
  }
  wordGoal: { enabled: boolean; perDay: number; show: 'never' | 'onClick' | 'bubble' }
  /** Own reminders (at most 20). */
  customReminders: CompanionCustomReminder[]
  /** Names the open `- [ ]` tasks of today's daily note. */
  taskReminder: { enabled: boolean; time: string }
  /** Pomodoro: the creature sleeps while the user works. */
  focus: { workMinutes: number; breakMinutes: number }
  /** Once a day the creature digs up an old note. */
  noteOfDay: { enabled: boolean; time: string }
  /** Short sounds; off by default. */
  sound: { enabled: boolean; volume: number }
  /** Feeding and petting, mood. */
  care: { enabled: boolean }
  /** Further creatures that live next to the main one (at most 2). */
  extraCreatures: string[]
  /** Streaks and badges; numbers and dates only. Lives with the settings, so it follows the user to other devices. */
  progress: CompanionProgress
  /** Reminders already handled today (on any device), so a second device does not repeat them. */
  doneToday: { date: string; keys: string[] }
}

/** What the companion remembers about the user's writing: numbers and dates only. */
export interface CompanionProgress {
  /** Local date (YYYY-MM-DD) of the last day with writing, or empty. */
  lastDay: string
  streak: number
  bestStreak: number
  totalWords: number
  goalDays: number
  mood: number
  moodDay: string
  badges: string[]
}

/** One reminder the user wrote. */
export interface CompanionCustomReminder {
  id: string
  text: string
  /** Time of day, `HH:mm`. */
  time: string
  repeat: 'daily' | 'weekdays' | 'once'
  enabled: boolean
}

/** Defaults for the companion; the feature is on by default and the creature is called "Slay". */
export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  enabled: true,
  creature: 'cat',
  name: 'Slay',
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
  progress: { lastDay: '', streak: 0, bestStreak: 0, totalWords: 0, goalDays: 0, mood: 60, moodDay: '', badges: [] },
  doneToday: { date: '', keys: [] },
}

export interface UserVaultSettings {
  /**
   * Dictionary the spellchecker loads. The client owns the language codes
   * (see `editor/spellcheck/protocol.ts`), so this is stored as a bounded
   * string rather than an enum the server would have to keep in step.
   */
  spellcheckLanguage: string
  /**
   * Dictation language for the voice-transcription feature: a Whisper language
   * code ('de', 'en', …) or 'auto'. Client-owned like `spellcheckLanguage`,
   * hence a bounded string.
   */
  transcriptionLanguage: string
  /** Whether a dictation recording is also kept as a vault audio attachment. */
  saveAudioAttachment: boolean
  /** App zoom factor (0.5–2.0). */
  zoom: number
  /** Knowledge-graph configuration; shape owned by the client. */
  graph: Record<string, unknown> | null
  /** Left sidebar panel layout; shape owned by the client. */
  sidebarPanel: Record<string, unknown> | null
  /** Right context panel layout; shape owned by the client. */
  contextPanel: Record<string, unknown> | null
  /** Selected activity-timeline range ('day'|'week'|'month'|'year'); null = default. */
  activityRange: string | null
  /**
   * Whether `![](url)` in a note auto-embeds the page in a sandboxed iframe.
   * Default off: auto-loading a third-party URL from a document is a tracking /
   * referer / clickjacking surface, and in a shared vault it would make a
   * reader's browser fetch URLs an author put there. Off = render a plain link.
   */
  webEmbedEnabled: boolean
  /** Whether the file explorer shows its name filter input above the file list (Obsidian 1.16 "Show search filter"). */
  explorerSearchFilter: boolean
  /** Calendar view: keys (`accountId:calendarId`) of the Google calendars the user switched off. */
  hiddenCalendars: string[]
  /** Companion (virtual creature) settings for this vault; replaced as a whole on write. */
  companion: CompanionSettings
}

// ─── Patch Types ─────────────────────────────────────────────────────────────

/*
 * Under `exactOptionalPropertyTypes` a plain `Partial<T>` rejects an object
 * that carries a key with an explicit `undefined` value, which is exactly what
 * a Zod-inferred request body is typed as. These patch types spell out the
 * `| undefined` so the route handlers can hand their parsed body straight to
 * the store without a cast.
 */

/** Partial toolbar update. */
export type ToolbarSettingsPatch = {
  visible?: boolean | undefined
  position?: 'left' | 'right' | undefined
  order?: string[] | undefined
  hidden?: string[] | undefined
  colors?: Record<string, string> | undefined
}

/** Partial account-wide UI settings update. */
export type UserUiSettingsPatch = {
  statusBarVisible?: boolean | undefined
  statusBarItems?: Record<string, boolean> | undefined
  explorerFollowActiveFile?: boolean | undefined
  toolbar?: ToolbarSettingsPatch | undefined
}

/** Partial per-vault settings update. */
export type UserVaultSettingsPatch = {
  [K in keyof UserVaultSettings]?: UserVaultSettings[K] | undefined
}

/** Defaults applied when a user has never changed a setting in a vault. */
export const DEFAULT_VAULT_SETTINGS: UserVaultSettings = {
  spellcheckLanguage: 'de',
  transcriptionLanguage: 'auto',
  saveAudioAttachment: false,
  zoom: 1,
  graph: null,
  sidebarPanel: null,
  contextPanel: null,
  activityRange: null,
  webEmbedEnabled: false,
  explorerSearchFilter: false,
  hiddenCalendars: [],
  companion: DEFAULT_COMPANION_SETTINGS,
}

// ─── Aggregate ───────────────────────────────────────────────────────────────

/** Full user preferences structure stored on disk. */
export interface UserPreferences {
  recentFiles: RecentFileEntry[]
  favorites: FavoriteEntry[]
  /** Account-wide UI settings. Absent on files written before this existed. */
  uiSettings: UserUiSettings
  /** Per-vault settings, keyed by vault ID. */
  vaultSettings: Record<string, UserVaultSettings>
}

// ─── Service Interface ───────────────────────────────────────────────────────

/** Service for reading and writing user preferences. */
export interface IPreferencesService {
  /** Get the recent files list for a user. */
  getRecentFiles(userId: string): Promise<RecentFileEntry[]>
  /** Save the recent files list for a user. Capped at 20 entries. */
  saveRecentFiles(userId: string, entries: RecentFileEntry[]): Promise<void>

  /** Get the favorites for a user. */
  getFavorites(userId: string): Promise<FavoriteEntry[]>
  /** Save the favorites for a user. Capped at 50 entries per vault. */
  saveFavorites(userId: string, entries: FavoriteEntry[]): Promise<void>


  /** Get the account-wide UI settings, merged over the defaults. */
  getUiSettings(userId: string): Promise<UserUiSettings>
  /**
   * Merge a partial UI settings update into the stored value.
   * Partial so one control can save without racing the rest of the form.
   */
  saveUiSettings(userId: string, patch: UserUiSettingsPatch): Promise<UserUiSettings>

  /** Get a user's settings for one vault, merged over the defaults. */
  getVaultSettings(userId: string, vaultId: string): Promise<UserVaultSettings>
  /** Merge a partial per-vault settings update into the stored value. */
  saveVaultSettings(
    userId: string,
    vaultId: string,
    patch: UserVaultSettingsPatch,
  ): Promise<UserVaultSettings>
  /** Remove all per-vault settings for a vault (called when a vault is deleted). */
  deleteVaultSettings(vaultId: string, userIds: string[]): Promise<void>
}
