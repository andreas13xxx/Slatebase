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
  /** Own reminders: local date each one last fired (a `once` reminder never fires again). */
  customFired: Record<string, string>
  /** Own reminders: no reminder before this timestamp (ms) after "later". */
  customSnoozed: Record<string, number>
  /** Local date the task check and the note-of-the-day check last ran. */
  tasksCheckedOn: string
  noteOfDayOn: string
}

/** Empty runtime state. */
export function emptyRuntime(): ReminderRuntime {
  return {
    snoozedUntil: {},
    offDate: '',
    offToday: [],
    dailyCheckedOn: '',
    customFired: {},
    customSnoozed: {},
    tasksCheckedOn: '',
    noteOfDayOn: '',
  }
}

/**
 * The first own reminder that is due: switched on, its time of day has come,
 * not yet fired today (a `once` reminder: never fired), not snoozed, and the
 * day fits the repeat rule. Pure, so it is easy to test.
 */
export function findDueCustomReminder(
  list: CompanionSettings['customReminders'],
  runtime: Pick<ReminderRuntime, 'customFired' | 'customSnoozed'>,
  now: number,
): CompanionSettings['customReminders'][number] | null {
  const today = localDate(now)
  const weekday = new Date(now).getDay()
  for (const item of list) {
    if (!item.enabled) continue
    if (item.repeat === 'weekdays' && (weekday === 0 || weekday === 6)) continue
    const fired = runtime.customFired[item.id]
    if (item.repeat === 'once' ? fired !== undefined : fired === today) continue
    if (minutesOfDay(now) < parseTime(item.time)) continue
    if ((runtime.customSnoozed[item.id] ?? 0) > now) continue
    return item
  }
  return null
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
  private custom: CompanionSettings['customReminders'] = []
  private doneDate = ''
  private doneToday = new Set<string>()
  private newDoneKeys: string[] = []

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

  /**
   * Takes over what another device already handled today. Keys of another
   * day are ignored; keys already known stay.
   */
  setRemoteDone(done: { date: string; keys: string[] }, now: number): void {
    if (done.date !== localDate(now)) return
    this.resetDoneIfNewDay(now)
    for (const key of done.keys) this.doneToday.add(key)
  }

  /** Keys marked since the last call, to be written to the settings. */
  drainDoneKeys(): string[] {
    const keys = this.newDoneKeys
    this.newDoneKeys = []
    return keys
  }

  /** All keys handled today (for writing the full list). */
  getDoneToday(now: number): { date: string; keys: string[] } {
    this.resetDoneIfNewDay(now)
    return { date: localDate(now), keys: [...this.doneToday] }
  }

  private resetDoneIfNewDay(now: number): void {
    const today = localDate(now)
    if (this.doneDate === today) return
    this.doneDate = today
    this.doneToday = new Set()
    this.newDoneKeys = []
  }

  private isDone(key: string, now: number): boolean {
    this.resetDoneIfNewDay(now)
    return this.doneToday.has(key)
  }

  private markDone(key: string, now: number): void {
    this.resetDoneIfNewDay(now)
    if (this.doneToday.has(key)) return
    this.doneToday.add(key)
    this.newDoneKeys.push(key)
  }

  /** Replaces the list of own reminders. */
  setCustom(list: CompanionSettings['customReminders']): void {
    this.custom = list
  }

  /** The own reminder that is due now, outside quiet hours; nothing is marked yet. */
  pollCustom(now: number): CompanionSettings['customReminders'][number] | null {
    if (isQuietTime(now, this.settings.quietHours)) return null
    const open = this.custom.filter((r) => !this.isDone(`custom:${r.id}`, now))
    return findDueCustomReminder(open, this.runtime, now)
  }

  /**
   * Once-a-day checks (task reminder, note of the day): true the first time the
   * time of day has come on a day, outside quiet hours; the day is then used up.
   */
  claimDaily(kind: 'tasks' | 'noteOfDay', cfg: { enabled: boolean; time: string }, now: number): boolean {
    if (!cfg.enabled || isQuietTime(now, this.settings.quietHours)) return false
    const field = kind === 'tasks' ? 'tasksCheckedOn' : 'noteOfDayOn'
    const today = localDate(now)
    if (this.runtime[field] === today || minutesOfDay(now) < parseTime(cfg.time)) return false
    this.runtime[field] = today
    if (this.isDone(kind, now)) return false // another device showed it today
    return true
  }

  /**
   * Settles a claimed once-a-day check. `handled` true (shown, or nothing to show):
   * the day is used up for every device. False (another bubble was open): the
   * claim is given back, so the next poll tries again instead of losing the day.
   */
  settleDaily(kind: 'tasks' | 'noteOfDay', handled: boolean, now: number): void {
    const field = kind === 'tasks' ? 'tasksCheckedOn' : 'noteOfDayOn'
    if (handled) this.markDone(kind, now)
    else this.runtime[field] = ''
  }

  /** Marks an own reminder as handled (`done`, `offToday`) or pushes it back (`snooze`). */
  answerCustom(id: string, action: 'done' | 'snooze' | 'offToday', now: number): void {
    if (action === 'snooze') {
      this.runtime.customSnoozed[id] = now + this.settings.snoozeMinutes * 60_000
    } else {
      this.runtime.customFired[id] = localDate(now)
      delete this.runtime.customSnoozed[id]
      // A "once" reminder is done for good through customFired; "today" is what other devices need to know.
      this.markDone(`custom:${id}`, now)
    }
  }

  /** The user did it; the counter starts over. */
  done(kind: ReminderKind, now: number = Date.now()): void {
    this.restart(kind)
    if (kind === 'daily') this.markDone('daily', now)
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
    if (kind === 'daily') this.markDone('daily', now)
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
      if (this.isDone('daily', now)) return null // another device handled it today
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
