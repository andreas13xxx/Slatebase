/**
 * Badges ("Erfolge") and streaks of the companion.
 *
 * Pure: takes the stored progress and says which badges it earns. Only numbers
 * and dates are kept, never note text. Wording is in the translation files
 * under `companion.badges.<id>`.
 *
 * @module companion/badges
 */

import type { TranslationKey } from '../i18n'

/** Ids of all badges. */
export const BADGE_IDS = ['streak3', 'streak7', 'streak30', 'words1000', 'words10000', 'goal1', 'goal10'] as const

/** One badge id. */
export type BadgeId = (typeof BADGE_IDS)[number]

/** What the companion remembers about the user's writing. */
export interface Progress {
  /** Local date (YYYY-MM-DD) of the last day with writing. */
  lastDay: string
  /** Consecutive days with writing, ending at `lastDay`. */
  streak: number
  /** Longest streak so far. */
  bestStreak: number
  /** Words written since the companion started counting. */
  totalWords: number
  /** Days the daily word goal was reached. */
  goalDays: number
  /** How content the creature is, 0 to 100. Never drops below 30: no punishment. */
  mood: number
  /** Local date the mood last drifted toward its resting value. */
  moodDay: string
  /** Badges already earned. */
  badges: BadgeId[]
}

/** Progress of a user who has not written yet. */
export function emptyProgress(): Progress {
  return { lastDay: '', streak: 0, bestStreak: 0, totalWords: 0, goalDays: 0, mood: 60, moodDay: '', badges: [] }
}

/** Mood never falls below this: the creature is never punished. */
export const MOOD_FLOOR = 30
/** The mood a creature drifts toward over the days. */
export const MOOD_REST = 60

/** Keeps a mood in its allowed range as a whole number. */
export function clampMood(value: number): number {
  return Math.round(Math.min(100, Math.max(MOOD_FLOOR, value)))
}

/** Coarse mood for the drawing. */
export function moodLevel(mood: number): 'low' | 'ok' | 'high' {
  return mood < 45 ? 'low' : mood < 80 ? 'ok' : 'high'
}

/** Changes the mood by `delta` (positive for care and writing). Returns a new object. */
export function adjustMood(progress: Progress, delta: number): Progress {
  const mood = clampMood(progress.mood + delta)
  return mood === progress.mood ? progress : { ...progress, mood }
}

/**
 * Once per day the mood moves a quarter of the way back to its resting value,
 * so it neither stays maxed out nor sinks while the user is away.
 */
export function driftMood(progress: Progress, today: string): Progress {
  if (progress.moodDay === today) return progress
  const mood = clampMood(progress.mood + (MOOD_REST - progress.mood) / 4)
  return { ...progress, mood, moodDay: today }
}

/** Translation key of a badge name. */
export function badgeKey(id: string): TranslationKey {
  return `companion.badges.${id}` as TranslationKey
}

/** Tolerant parse of stored progress. */
export function normalizeProgress(raw: unknown): Progress {
  const base = emptyProgress()
  if (typeof raw !== 'object' || raw === null) return base
  const r = raw as Record<string, unknown>
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)
  return {
    lastDay: typeof r['lastDay'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r['lastDay']) ? r['lastDay'] : '',
    streak: num(r['streak']),
    bestStreak: num(r['bestStreak']),
    totalWords: num(r['totalWords']),
    goalDays: num(r['goalDays']),
    mood: typeof r['mood'] === 'number' && Number.isFinite(r['mood']) ? clampMood(r['mood']) : base.mood,
    moodDay: typeof r['moodDay'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r['moodDay']) ? r['moodDay'] : '',
    badges: Array.isArray(r['badges'])
      ? BADGE_IDS.filter((id) => (r['badges'] as unknown[]).includes(id))
      : [],
  }
}

/** The day before `date` (both `YYYY-MM-DD`), in local calendar arithmetic. */
export function previousDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const prev = new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - 1)
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}-${String(prev.getDate()).padStart(2, '0')}`
}

/** Records writing on `today`: extends or restarts the streak. Returns a new object. */
export function recordWritingDay(progress: Progress, today: string): Progress {
  if (progress.lastDay === today) return progress
  const streak = progress.lastDay === previousDay(today) ? progress.streak + 1 : 1
  return { ...progress, lastDay: today, streak, bestStreak: Math.max(progress.bestStreak, streak) }
}

/** Badges the progress earns that it does not have yet. */
export function newBadges(progress: Progress): BadgeId[] {
  const earned: BadgeId[] = []
  const check = (id: BadgeId, ok: boolean): void => {
    if (ok && !progress.badges.includes(id)) earned.push(id)
  }
  check('streak3', progress.bestStreak >= 3)
  check('streak7', progress.bestStreak >= 7)
  check('streak30', progress.bestStreak >= 30)
  check('words1000', progress.totalWords >= 1000)
  check('words10000', progress.totalWords >= 10000)
  check('goal1', progress.goalDays >= 1)
  check('goal10', progress.goalDays >= 10)
  return earned
}
