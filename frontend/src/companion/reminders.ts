/**
 * Reminder scheduling for the companion.
 *
 * Breaks and stretches count only *active* time (input within the last minute),
 * so a coffee break does not trigger a break reminder. Stretches run on the same
 * interval as breaks, half an interval apart, so the two alternate.
 * The daily-note reminder is time-of-day based and asks the controller to check
 * whether today's note exists before it shows anything.
 *
 * Quiet hours hold every reminder back; snoozing and "off for today" are kept
 * in a small runtime record (numbers and dates only, never note text).
 *
 * @module companion/reminders
 */

import type { CompanionSettings } from '../api'
import type { ReminderKind } from './types'

/** Input younger than this counts as "the user is working". */
export const ACTIVE_WINDOW_MS = 60_000

/** Persisted part of the scheduler. */
export interface ReminderRuntime {
  /** Per kind: no reminder before this timestamp (ms). */
  snoozedUntil: Partial<Record<ReminderKind, number>>
  /** Local date (YYYY-MM-DD) the "off for today" choice belongs to. */
  offDate: string
  offToday: ReminderKind[]
  /** Local date the daily check last ran, so it runs once per day. */
  dailyCheckedOn: string
}

/** Empty runtime state. */
export function emptyRuntime(): ReminderRuntime {
  return { snoozedUntil: {}, offDate: '', offToday: [], dailyCheckedOn: '' }
}

/** `YYYY-MM-DD` in local time. */
export function localDate(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Minutes since local midnight. */
function minutesOfDay(ms: number): number {
  const d = new Date(ms)
  return d.getHours() * 60 + d.getMinutes()
}

/** Parses `HH:mm` into minutes since midnight. */
export function parseTime(value: string): number {
  const [h, m] = value.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Whether `ms` lies in the quiet hours; a window that crosses midnight works. */
export function isQuietTime(ms: number, quiet: CompanionSettings['reminders']['quietHours']): boolean {
  if (!quiet.enabled) return false
  const now = minutesOfDay(ms)
  const from = parseTime(quiet.from)
  const to = parseTime(quiet.to)
  if (from === to) return false
  return from < to ? now >= from && now < to : now >= from || now < to
}

/** Schedules reminders from the companion settings. */
export class ReminderScheduler {
  private settings: CompanionSettings['reminders']
  private runtime: ReminderRuntime
  private lastActivity = 0
  private lastAdvance: number
  private activeMs = { break: 0, stretch: 0 }

  constructor(settings: CompanionSettings['reminders'], now: number, runtime: ReminderRuntime = emptyRuntime()) {
    this.settings = settings
    this.runtime = runtime
    this.lastAdvance = now
    this.resetCounters()
  }

  /** Applies changed settings; counters restart when the interval changed. */
  configure(settings: CompanionSettings['reminders']): void {
    const intervalChanged = settings.break.everyMinutes !== this.settings.break.everyMinutes
    this.settings = settings
    if (intervalChanged) this.resetCounters()
  }

  /** The state worth persisting. */
  getRuntime(): ReminderRuntime {
    return this.runtime
  }

  /** Records user input; only this keeps the "active time" counters running. */
  recordActivity(now: number): void {
    this.lastActivity = now
  }

  /** The user asked for "later". */
  snooze(kind: ReminderKind, now: number): void {
    this.runtime.snoozedUntil[kind] = now + this.settings.snoozeMinutes * 60_000
    this.restart(kind)
    if (kind === 'daily') this.runtime.dailyCheckedOn = ''
  }

  /** The user did it; the counter starts over. */
  done(kind: ReminderKind): void {
    this.restart(kind)
  }

  /** No more of this kind today. */
  offForToday(kind: ReminderKind, now: number): void {
    const today = localDate(now)
    if (this.runtime.offDate !== today) {
      this.runtime.offDate = today
      this.runtime.offToday = []
    }
    if (!this.runtime.offToday.includes(kind)) this.runtime.offToday.push(kind)
    this.restart(kind)
  }

  /**
   * Advances the active-time counters and returns the reminder that is due now.
   * At most one kind is returned per call; the caller shows it and calls
   * `snooze`, `done` or `offForToday` with the answer.
   */
  poll(now: number): ReminderKind | null {
    const dt = Math.max(0, now - this.lastAdvance)
    this.lastAdvance = now
    if (now - this.lastActivity <= ACTIVE_WINDOW_MS) {
      this.activeMs.break += dt
      this.activeMs.stretch += dt
    }
    if (isQuietTime(now, this.settings.quietHours)) return null

    const interval = this.settings.break.everyMinutes * 60_000
    if (this.isReady('break', now) && this.activeMs.break >= interval) {
      this.activeMs.break = 0
      return 'break'
    }
    if (this.isReady('stretch', now) && this.activeMs.stretch >= interval) {
      this.activeMs.stretch = 0
      return 'stretch'
    }
    if (this.isReady('daily', now) && this.dailyIsDue(now)) {
      this.runtime.dailyCheckedOn = localDate(now)
      return 'daily'
    }
    return null
  }

  private isReady(kind: ReminderKind, now: number): boolean {
    if (!this.settings[kind].enabled) return false
    if (this.runtime.offDate === localDate(now) && this.runtime.offToday.includes(kind)) return false
    return (this.runtime.snoozedUntil[kind] ?? 0) <= now
  }

  private dailyIsDue(now: number): boolean {
    return (
      this.runtime.dailyCheckedOn !== localDate(now) &&
      minutesOfDay(now) >= parseTime(this.settings.daily.time)
    )
  }

  private restart(kind: ReminderKind): void {
    if (kind === 'break') this.activeMs.break = 0
    if (kind === 'stretch') this.activeMs.stretch = 0
  }

  private resetCounters(): void {
    const interval = this.settings.break.everyMinutes * 60_000
    this.activeMs = { break: 0, stretch: -interval / 2 }
  }
}
