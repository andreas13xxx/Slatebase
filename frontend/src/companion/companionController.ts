/**
 * Controller of the companion: owns position, state, bubble and the clock.
 *
 * Has no DOM access of its own — everything it needs from the page (window
 * size, the cursor area to keep clear, time, randomness, storage) comes in
 * through `CompanionEnv`, so tests can drive it with fake time.
 *
 * The overlay calls `tick()` once per animation frame and reads `getPosition()`
 * for the transform; React re-renders only when `getSnapshot()` changes
 * (state, facing, bubble, ...), not on every step.
 *
 * @module companion/companionController
 */

import type { CompanionSettings } from '../api'
import {
  adjustMood,
  driftMood,
  moodLevel,
  newBadges,
  normalizeProgress,
  recordWritingDay,
  type Progress,
} from './badges'
import { pickExercise } from './exercises'
import {
  SIZE_PX,
  SPEED_PX_PER_SECOND,
  basketRect,
  basketSleepPosition,
  clampToViewport,
  hideCover,
  peekClip,
  peekPosition,
  pickRestSpot,
  restCandidates,
  rollBall,
  standingAt,
  stepToward,
  toyDiameter,
  touchesAny,
} from './movement'
import { ReminderScheduler, localDate, type ReminderRuntime } from './reminders'
import { INITIAL_MACHINE_STATE, RESTING_STATES, STATE_DURATION_MS, transition, type MachineState } from './state-machine'
import type {
  BasketRect,
  BubbleAction,
  CompanionBubble,
  CompanionSnapshot,
  CompanionThought,
  HideSpot,
  MachineEvent,
  Point,
  Rect,
  ReminderKind,
  ThoughtKind,
  ToyState,
} from './types'
import { THOUGHT_VARIANTS } from './thoughts'
import type { SoundCue } from './sounds'
import type { OpenTasks } from './tasks'
import { DailyWordCounter, type WordCounterState } from './wordCounter'

/** No input for this long and the creature goes to sleep. */
export const SLEEP_AFTER_MS = 5 * 60_000
/** A key press this recent counts as "typing". */
export const TYPING_HOLD_MS = 1500
/** An unanswered reminder bubble turns into a snooze after this long. */
export const REMINDER_PATIENCE_MS = 10 * 60_000
/** Info bubbles (goal, words) disappear by themselves after this long. */
export const INFO_BUBBLE_MS = 20_000
/** Feeding counts at most this often. */
export const FEED_COOLDOWN_MS = 10 * 60_000
/** A thought bubble disappears by itself after this long. */
export const THOUGHT_MS = 6000
/** First hunger or dream thought of a session comes no earlier than this. */
const AMBIENT_FIRST_MS = 2 * 60_000
/** Between two hunger or dream thoughts: this long plus up to as much again. */
const AMBIENT_GAP_MS = 10 * 60_000
/** Without a meal for this long the creature gets hungry (also when its mood is low). */
const HUNGER_AFTER_MS = 2 * 60 * 60_000
/** Pointer travel over the creature that counts as one stroke. */
export const STROKE_DISTANCE_PX = 90
/** Mood gain of a meal, of a stroke and of a day with writing. */
const FEED_MOOD_GAIN = 20
const PET_MOOD_GAIN = 3
const WRITING_MOOD_GAIN = 5
/** Word counts are written to the settings at most this often. */
const PROGRESS_SAVE_MS = 60_000
/** Petting counts at most this often. */
const PET_COOLDOWN_MS = 10_000
/** The cursor area is re-measured at most this often. */
const AVOID_REFRESH_MS = 250
/** The pointer starts a game at most this often. */
const POINTER_PLAY_COOLDOWN_MS = 3000
/** Average idle time before the creature wanders to another spot. */
const WANDER_AFTER_MS = 12_000
/** How often saved state is written. */
const SAVE_INTERVAL_MS = 5000
/** Scale of the creature while the user types and the setting says "shrink". */
const SHRINK_SCALE = 0.6

/** The ball of yarn stays on the floor this long after the last game. */
const TOY_LIFETIME_MS = 90_000
/** A ball at rest is batted again after this pause. */
const BAT_PAUSE_MS = 600

/** Things the page environment reads on demand. */
export interface EnvSources {
  /** Paths of all files in the vault. */
  listFiles: () => string[]
  /** Path of the note open in the active tab, or null. */
  activePath: () => string | null
}

/** What the controller needs from the page. */
export interface CompanionEnv {
  now(): number
  rng(): number
  viewport(): { w: number; h: number }
  /** Y coordinate of the floor: top of the status bar, or the window bottom. */
  floorY(): number
  /** Rectangles the creature must not rest on (the area around the text cursor). */
  avoidRects(): Rect[]
  /** Whether the point lies over the editor text. */
  isOverEditor(p: Point): boolean
  /** Whether today's daily note does not exist yet. */
  isDailyNoteMissing(): Promise<boolean>
  loadRuntime(): ReminderRuntime | undefined
  saveRuntime(runtime: ReminderRuntime): void
  loadWords(): WordCounterState | undefined
  saveWords(state: WordCounterState): void
  /** Gives the page environment the sources it reads on demand (optional). */
  setSources?(sources: EnvSources): void
  /** Plays a short cue (optional: tests need not provide it). */
  playSound?(cue: SoundCue, volume: number): void
  /** Screen rectangle of the active note's explorer row or graph node, for "inspect"; null when not visible. */
  inspectTarget?(): Rect | null
  /** Open tasks of today's daily note, or null when there is no note or none is open. */
  loadOpenTasks?(): Promise<(OpenTasks & { path: string }) | null>
  /** A random note path for the note of the day, or null when the vault has no note. */
  pickNoteOfDay?(): Promise<string | null>
  /** Writes the reminders handled today to the settings, so other devices see them (optional). */
  saveDone?(done: { date: string; keys: string[] }): void
  /** Writes streaks and badges to the settings (optional: tests need not provide it). */
  saveProgress?(progress: Progress): void
  /** Places the creature can hide behind (toolbar, side panels, status bar); optional. */
  hideSpots?(size: number): HideSpot[]
  /** True when this creature has a basket and a ball of yarn (the main creature only). */
  props?: boolean
}

/** Controls one creature. */
export class CompanionController {
  private settings: CompanionSettings
  private reducedMotion = false
  private pageVisible = true
  private machine: MachineState = INITIAL_MACHINE_STATE
  private stateSince: number
  private pos: Point
  private target: Point | null = null
  private facing: 'left' | 'right' = 'left'
  private lastInputAt: number
  private lastKeyAt = 0
  private pointer: Point | null = null
  private lastPointerPlayAt = 0
  private bubble: CompanionBubble | null = null
  private bubbleSince = 0
  private thought: CompanionThought | null = null
  private thoughtSince = 0
  private nextThoughtId = 1
  private nextAmbientAt: number
  private readonly startedAt: number
  private strokeDistance = 0
  private pending: CompanionBubble | null = null
  private nextBubbleId = 1
  private dragging = false
  private pollAccumulator = 0
  private saveAccumulator = 0
  private wordsDirty = false
  private avoidCache: Rect[] = []
  private avoidAt = -Infinity
  private nextWanderAt: number
  private hideSpot: HideSpot | null = null
  private toy: ToyState | null = null
  private toyVx = 0
  private toyExpiresAt = 0
  private lastBatAt = -Infinity
  private focus: { phase: 'work' | 'break'; endsAt: number } | null = null
  private progress: Progress
  private progressSavedAt = -Infinity
  private lastFeedAt = -Infinity
  private lastPetAt = -Infinity
  private scheduler: ReminderScheduler
  private counter: DailyWordCounter
  private snapshot: CompanionSnapshot
  private readonly subscribers = new Set<() => void>()

  private readonly env: CompanionEnv

  constructor(env: CompanionEnv, settings: CompanionSettings) {
    this.env = env
    this.settings = settings
    const now = env.now()
    this.stateSince = now
    this.lastInputAt = now
    this.nextWanderAt = now + WANDER_AFTER_MS
    this.startedAt = now
    this.nextAmbientAt = now + AMBIENT_FIRST_MS
    this.scheduler = new ReminderScheduler(settings.reminders, now, env.loadRuntime())
    this.scheduler.setCustom(settings.customReminders)
    this.scheduler.setRemoteDone(settings.doneToday, now)
    this.progress = driftMood(normalizeProgress(settings.progress), localDate(now))
    this.counter = new DailyWordCounter(env.loadWords())
    const size = SIZE_PX[settings.size]
    const vp = env.viewport()
    this.pos = clampToViewport({ x: vp.w - size - 40, y: env.floorY() - size - 2 }, size, vp)
    this.snapshot = this.buildSnapshot(now)
  }

  // ─── Subscription ──────────────────────────────────────────────────────────

  /** Subscribes to snapshot changes; returns the unsubscribe function. */
  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb)
    return () => { this.subscribers.delete(cb) }
  }

  /** Stable between changes, so it works with `useSyncExternalStore`. */
  getSnapshot = (): CompanionSnapshot => this.snapshot

  /** Current top-left of the creature box; read every frame by the view. */
  getPosition(): Point {
    return this.pos
  }

  /** `clip-path` for the creature box while it hides behind a window part; null otherwise. */
  getClip(): string | null {
    if (this.machine.state !== 'hide' || this.hideSpot === null) return null
    const cover = hideCover(this.env.now() - this.stateSince)
    return peekClip(this.hideSpot, SIZE_PX[this.settings.size], cover)
  }

  /** The basket, or null when this creature has none (the ghost hovers, it does not lie in a basket). */
  getBasket(): BasketRect | null {
    if (this.env.props !== true || !this.settings.enabled || this.settings.creature === 'ghost') return null
    return basketRect(this.env.viewport(), SIZE_PX[this.settings.size], this.env.floorY())
  }

  /** The ball of yarn, or null when none lies around. */
  getToy(): ToyState | null {
    return this.toy
  }

  // ─── Configuration ─────────────────────────────────────────────────────────

  /** Applies changed settings. */
  configure(settings: CompanionSettings, reducedMotion: boolean): void {
    this.settings = settings
    this.reducedMotion = reducedMotion
    this.scheduler.configure(settings.reminders)
    this.scheduler.setCustom(settings.customReminders)
    this.scheduler.setRemoteDone(settings.doneToday, this.env.now())
    // Another device may be ahead; never go backwards.
    if (settings.progress.totalWords > this.progress.totalWords || settings.progress.lastDay > this.progress.lastDay) {
      this.progress = normalizeProgress(settings.progress)
    }
    if (!settings.enabled) {
      this.bubble = null
      this.thought = null
      this.pending = null
      this.focus = null
    }
    this.pos = clampToViewport(this.pos, SIZE_PX[settings.size], this.env.viewport())
    this.refresh()
  }

  /** The tab became visible or hidden; the creature rests while hidden. */
  setPageVisible(visible: boolean): void {
    this.pageVisible = visible
    this.refresh()
  }

  // ─── Input from the page ───────────────────────────────────────────────────

  /** A key was pressed. */
  notifyKey(): void {
    const now = this.env.now()
    this.lastKeyAt = now
    this.noteInput(now)
    // A focus session keeps the creature asleep: typing is exactly what it is for.
    if (this.focus?.phase !== 'work') this.dispatch({ type: 'typing' })
    this.refresh()
  }

  /** A click, a touch or the wheel: the user is there. */
  notifyInput(): void {
    this.noteInput(this.env.now())
    if (this.focus?.phase !== 'work') this.dispatch({ type: 'input' })
  }

  /** The pointer moved. */
  notifyPointer(p: Point): void {
    const now = this.env.now()
    this.pointer = p
    // Moving the mouse keeps the creature awake but does not wake a sleeping one.
    this.noteInput(now)
    if (this.settings.followPointer && now - this.lastPointerPlayAt >= POINTER_PLAY_COOLDOWN_MS && !this.env.isOverEditor(p)) {
      this.lastPointerPlayAt = now
      this.dispatch({ type: 'pointerMoved' })
    }
  }

  /** The rest of the app reports an event (see `companionBridge.ts`). */
  notify(event: 'noteSaved' | 'noteCreated' | 'toggleFocus' | 'feed' | 'pet'): void {
    if (!this.settings.enabled) return
    if (event === 'toggleFocus') this.toggleFocus()
    else if (event === 'feed') this.feed()
    else if (event === 'pet') this.pet()
    else this.dispatch({ type: event })
  }

  /** Feeds the creature: a bigger mood boost, at most once every ten minutes. */
  feed(): void {
    if (!this.settings.enabled || !this.settings.care.enabled) return
    const now = this.env.now()
    this.noteInput(now)
    if (now - this.lastFeedAt < FEED_COOLDOWN_MS) {
      this.dispatch({ type: 'poke' })
      this.showThought('full')
      return
    }
    this.lastFeedAt = now
    this.changeMood(FEED_MOOD_GAIN)
    this.dispatch({ type: 'noteSaved' })
    this.showThought('fed')
    if (this.settings.sound.enabled) this.env.playSound?.('happy', this.settings.sound.volume)
  }

  /** Milliseconds until the creature can be fed again; 0 when it can be fed now. */
  getFeedCooldownMs(): number {
    return Math.max(0, FEED_COOLDOWN_MS - (this.env.now() - this.lastFeedAt))
  }

  /** Strokes the creature on purpose (menu, command): always answers, the mood gain follows the cooldown. */
  pet(): void {
    if (!this.settings.enabled || !this.settings.care.enabled) return
    const now = this.env.now()
    this.noteInput(now)
    this.dispatch({ type: 'poke' })
    this.stroke(now, true)
  }

  /** The pointer moved by `distance` px over the resting creature; enough travel counts as a stroke. */
  strokeMove(distance: number): void {
    if (!this.settings.enabled || !this.settings.care.enabled || this.dragging) return
    this.strokeDistance += distance
    if (this.strokeDistance < STROKE_DISTANCE_PX) return
    this.strokeDistance = 0
    const now = this.env.now()
    if (now - this.lastPetAt < PET_COOLDOWN_MS) return
    this.noteInput(now)
    this.dispatch({ type: 'poke' })
    this.stroke(now, false)
  }

  /** The pointer left the creature: the next stroke starts from zero. */
  endStroke(): void {
    this.strokeDistance = 0
  }

  /** A stroke: a little mood (at most every ten seconds) and a purr. */
  private stroke(now: number, explicit: boolean): void {
    const ready = now - this.lastPetAt >= PET_COOLDOWN_MS
    if (ready) {
      this.lastPetAt = now
      this.changeMood(PET_MOOD_GAIN)
    }
    if (ready || explicit) this.showThought('purr')
  }

  /** Raises or lowers the mood and saves it. */
  private changeMood(delta: number): void {
    const next = adjustMood(this.progress, delta)
    if (next === this.progress) return
    this.progress = next
    this.env.saveProgress?.(next)
    this.refresh()
  }

  /** Feeds the active document's word count; counts only growth while writing. */
  observeWords(docKey: string | null, words: number): void {
    if (!this.settings.enabled) return
    const now = this.env.now()
    const before = this.counter.total(now)
    if (this.counter.observe(docKey, words, now)) this.wordsDirty = true
    const delta = this.counter.total(now) - before
    if (delta > 0) this.recordProgress(delta, false, now)
    if (!this.settings.wordGoal.enabled) return
    if (this.counter.takeGoalReached(this.settings.wordGoal.perDay, now)) {
      this.wordsDirty = true
      this.recordProgress(0, true, now)
      this.dispatch({ type: 'noteSaved' })
      if (this.settings.wordGoal.show === 'bubble') {
        this.showBubble({
          kind: 'goal',
          words: this.counter.total(now),
          goal: this.settings.wordGoal.perDay,
          actions: ['done'],
        })
      }
    }
  }

  /** Shows `text` in a bubble (plugin API); ignored while another bubble is open. */
  say(text: string): void {
    if (!this.settings.enabled || this.bubble !== null || this.pending !== null) return
    this.showBubble({ kind: 'custom', text, actions: ['done'] })
    this.dispatch({ type: 'poke' })
  }

  /** Hands the environment the file list and active note it reads on demand. */
  setSources(sources: EnvSources): void {
    this.env.setSources?.(sources)
  }

  /** Starts a focus session (Pomodoro) or ends the running one. */
  toggleFocus(): void {
    if (!this.settings.enabled) return
    if (this.focus !== null) {
      this.focus = null
      // The session's own break/work bubble is obsolete once it is over.
      if (this.bubble?.kind === 'focusBreak' || this.bubble?.kind === 'focusWork') this.bubble = null
      this.showThought('focusEnd')
      this.refresh()
      return
    }
    const now = this.env.now()
    this.focus = { phase: 'work', endsAt: now + this.settings.focus.workMinutes * 60_000 }
    this.bubble = null
    this.dispatch({ type: 'sleepy' })
    this.showThought('focusStart')
    this.refresh()
  }

  /** Whether a focus session is running, and in which phase. */
  getFocusPhase(): 'work' | 'break' | null {
    return this.focus?.phase ?? null
  }

  /** Phase and remaining time of the running focus session, or null. */
  getFocusInfo(): { phase: 'work' | 'break'; remainingMs: number } | null {
    if (this.focus === null) return null
    return { phase: this.focus.phase, remainingMs: Math.max(0, this.focus.endsAt - this.env.now()) }
  }

  /** The user clicked the creature. */
  click(): void {
    const now = this.env.now()
    this.noteInput(now)
    this.dispatch({ type: 'poke' })
    if (this.settings.care.enabled) this.stroke(now, false)
    const goal = this.settings.wordGoal
    if (goal.enabled && goal.show !== 'never' && this.bubble === null) {
      this.showBubble({ kind: 'words', words: this.counter.total(now), goal: goal.perDay, actions: ['done'] })
    }
  }

  /** The user answered the bubble. */
  answerBubble(action: BubbleAction): void {
    const bubble = this.bubble
    if (bubble === null) return
    const now = this.env.now()
    if (bubble.kind === 'break' || bubble.kind === 'stretch' || bubble.kind === 'daily') {
      this.applyAnswer(bubble.kind, action, now)
    } else if (bubble.kind === 'custom' && bubble.customId !== undefined) {
      this.scheduler.answerCustom(bubble.customId, action === 'snooze' ? 'snooze' : action === 'offToday' ? 'offToday' : 'done', now)
      this.saveRuntime()
    }
    this.bubble = null
    this.dispatch({ type: 'reminderDone' })
    this.refresh()
  }

  /** Starts dragging the creature. */
  beginDrag(): void {
    if (this.machine.state === 'hide') this.leaveHiding()
    this.dragging = true
    this.target = null
    this.machine = { state: 'idle', after: 'idle' }
    this.stateSince = this.env.now()
    this.refresh()
  }

  /** Moves a dragged creature so its centre follows the pointer. */
  dragTo(p: Point): void {
    if (!this.dragging) return
    const size = SIZE_PX[this.settings.size]
    this.pos = clampToViewport({ x: p.x - size / 2, y: p.y - size / 2 }, size, this.env.viewport())
  }

  /** Lets go of the creature where it is. */
  endDrag(): void {
    this.dragging = false
    this.noteInput(this.env.now())
    this.refresh()
  }

  // ─── Clock ─────────────────────────────────────────────────────────────────

  /** Advances the creature by `dtMs`; called once per animation frame. */
  tick(dtMs: number): void {
    if (!this.settings.enabled || !this.pageVisible) return
    const now = this.env.now()
    const size = SIZE_PX[this.settings.size]
    const viewport = this.env.viewport()
    const typing = this.isTyping(now)

    this.pollAccumulator += dtMs
    if (this.pollAccumulator >= 1000) {
      this.pollAccumulator = 0
      this.pollReminders(now, typing)
      this.pollThoughts(now, typing)
    }

    this.expireBubble(now)
    this.expireThought(now)
    this.advanceFocus(now)

    this.advanceToy(dtMs, now)
    if (!this.dragging) {
      this.autonomy(now, typing, size)
      this.move(dtMs, size)
    }
    this.pos = clampToViewport(this.pos, size, viewport)

    this.saveAccumulator += dtMs
    if (this.saveAccumulator >= SAVE_INTERVAL_MS) {
      this.saveAccumulator = 0
      this.persist()
    }
    this.refresh()
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  /** Updates streak, totals and badges; saves them and announces a new badge. */
  private recordProgress(words: number, goalReached: boolean, now: number): void {
    const firstOfDay = this.progress.lastDay !== localDate(now)
    let next = recordWritingDay(this.progress, localDate(now))
    if (firstOfDay) next = adjustMood(next, WRITING_MOOD_GAIN)
    next = {
      ...next,
      totalWords: next.totalWords + words,
      goalDays: next.goalDays + (goalReached ? 1 : 0),
    }
    const earned = newBadges(next)
    if (earned.length > 0) next = { ...next, badges: [...next.badges, ...earned] }
    if (next === this.progress) return
    this.progress = next
    // Word by word would mean a settings write (and a sync echo) per word. Save on the
    // events that matter, otherwise at most once a minute.
    const important = firstOfDay || goalReached || earned.length > 0
    if (important || now - this.progressSavedAt >= PROGRESS_SAVE_MS) {
      this.progressSavedAt = now
      this.env.saveProgress?.(next)
    }
    const badge = earned[0]
    if (badge !== undefined && this.bubble === null) {
      this.showBubble({ kind: 'badge', badgeId: badge, actions: ['done'] })
      this.dispatch({ type: 'noteSaved' })
    }
  }

  /** Moves a running focus session from work to break to work; the creature sleeps while the user works. */
  private advanceFocus(now: number): void {
    const focus = this.focus
    if (focus === null) return
    if (now >= focus.endsAt) {
      if (focus.phase === 'work') {
        this.focus = { phase: 'break', endsAt: now + this.settings.focus.breakMinutes * 60_000 }
        this.showBubble({ kind: 'focusBreak', actions: ['done'] })
        this.dispatch({ type: 'noteSaved' })
      } else {
        this.focus = { phase: 'work', endsAt: now + this.settings.focus.workMinutes * 60_000 }
        this.showBubble({ kind: 'focusWork', actions: ['done'] })
      }
    }
    if (this.focus?.phase === 'work' && this.machine.state !== 'sleep' && this.machine.state !== 'walk' && !this.dragging) {
      this.dispatch({ type: 'sleepy' })
    }
  }

  private isTyping(now: number): boolean {
    return now - this.lastKeyAt < TYPING_HOLD_MS
  }

  private noteInput(now: number): void {
    this.lastInputAt = now
    this.scheduler.recordActivity(now)
  }

  private avoid(now: number): Rect[] {
    if (now - this.avoidAt >= AVOID_REFRESH_MS) {
      this.avoidCache = this.env.avoidRects()
      this.avoidAt = now
    }
    return this.avoidCache
  }

  /** Sleepiness, wandering, state timers and getting out of the way. */
  private autonomy(now: number, typing: boolean, size: number): void {
    const state = this.machine.state

    if (now - this.lastInputAt > SLEEP_AFTER_MS && state !== 'sleep') {
      this.dispatch({ type: 'sleepy' })
    }

    const duration = STATE_DURATION_MS[state]
    if (duration !== undefined && now - this.stateSince >= duration) {
      this.dispatch({ type: 'timeout' })
    }

    if (this.machine.state === 'idle' && now >= this.nextWanderAt) {
      this.nextWanderAt = now + WANDER_AFTER_MS * (0.5 + this.env.rng())
      this.dispatch({ type: 'wander' })
    }

    // A reminder waiting to be shown must never be lost (e.g. after a drag reset the state).
    // During a focus phase it waits: it is shown once the work phase is over.
    if (this.pending !== null && this.focus?.phase !== 'work' && this.machine.state !== 'remind' && !(this.machine.state === 'walk' && this.machine.after === 'remind')) {
      this.dispatch({ type: 'reminderDue' })
    }

    // Never stay on the text the user is working on.
    const resting = this.machine.state !== 'walk' && this.machine.state !== 'play' && this.machine.state !== 'toy' && this.machine.state !== 'hide'
    if (resting && (typing || this.machine.state === 'idle' || this.machine.state === 'sleep')) {
      if (touchesAny(this.pos, size, this.avoid(now))) this.evade(size)
    }
  }

  private evade(size: number): void {
    const state = this.machine.state
    this.machine = { state: 'walk', after: state === 'remind' ? 'remind' : 'idle' }
    this.stateSince = this.env.now()
    this.chooseTarget(size)
  }

  /** Rolls the ball of yarn and removes it when it has lain around long enough. */
  private advanceToy(dtMs: number, now: number): void {
    const toy = this.toy
    if (toy === null) return
    if (now >= this.toyExpiresAt && this.machine.state !== 'toy') {
      this.toy = null
      this.toyVx = 0
      return
    }
    if (this.toyVx !== 0) {
      const rolled = rollBall(toy, this.toyVx, dtMs, this.env.viewport().w)
      this.toy = rolled.toy
      this.toyVx = rolled.vx
    }
  }

  /** Puts a ball of yarn on the floor some way in front of the creature, unless one lies around already. */
  private ensureToy(size: number): ToyState {
    if (this.toy !== null) return this.toy
    const vp = this.env.viewport()
    const d = toyDiameter(size)
    const room = vp.w / 2 > this.pos.x ? 1 : -1
    const distance = 160 + this.env.rng() * 200
    const x = Math.min(Math.max(4, this.pos.x + size / 2 + room * distance), vp.w - d - 4)
    this.toy = { x, y: this.env.floorY() - d - 1, d, rot: 0 }
    this.toyVx = 0
    return this.toy
  }

  /** Where the creature stands to play with the ball: just behind it, facing it. */
  private toyStance(toy: ToyState, size: number, facing: 'left' | 'right'): Point {
    const y = this.env.floorY() - size - 2
    return facing === 'right' ? { x: toy.x - size * 0.9, y } : { x: toy.x + toy.d - size * 0.1, y }
  }

  /** The creature plays with the ball: it bats it away and runs after it. */
  private playWithToy(dtMs: number, size: number, now: number): void {
    const toy = this.ensureToy(size)
    this.toyExpiresAt = now + TOY_LIFETIME_MS
    const ballMid = toy.x + toy.d / 2
    const myMid = this.pos.x + size / 2
    if (this.toyVx === 0) this.facing = ballMid > myMid ? 'right' : 'left'
    const stance = this.toyStance(toy, size, this.facing)
    const close = Math.abs(stance.x - this.pos.x) < 6
    if (this.toyVx === 0 && close && now - this.lastBatAt > BAT_PAUSE_MS) {
      // A pat with the paw: the ball rolls away in the direction the creature faces.
      this.lastBatAt = now
      this.toyVx = (this.facing === 'right' ? 1 : -1) * (210 + this.env.rng() * 150)
    }
    this.stepTo(stance, SPEED_PX_PER_SECOND[this.settings.speed] * 1.4, dtMs, () => undefined)
  }

  /** Hide: slip behind the window part, peek out, step out again. */
  private hideBehind(size: number, now: number): void {
    const spot = this.hideSpot
    if (spot === null) return
    this.pos = peekPosition(spot, size, hideCover(now - this.stateSince))
  }

  private move(dtMs: number, size: number): void {
    const { state } = this.machine
    const now = this.env.now()
    if (state === 'hide') {
      this.hideBehind(size, now)
      return
    }
    if (state === 'toy') {
      this.playWithToy(dtMs, size, now)
      return
    }
    if (state === 'walk' && this.target !== null) {
      this.stepTo(this.target, SPEED_PX_PER_SECOND[this.settings.speed], dtMs, () => {
        this.dispatch({ type: 'arrived' })
      })
      return
    }
    if (state === 'walk') {
      this.dispatch({ type: 'arrived' })
      return
    }
    if (state === 'play' && this.settings.followPointer && this.pointer !== null && !this.env.isOverEditor(this.pointer)) {
      const goal = clampToViewport({ x: this.pointer.x - size / 2, y: this.pointer.y - size / 2 }, size, this.env.viewport())
      if (Math.hypot(goal.x - this.pos.x, goal.y - this.pos.y) > size * 0.6) {
        this.stepTo(goal, SPEED_PX_PER_SECOND[this.settings.speed] * 1.3, dtMs, () => undefined)
      }
    }
  }

  private stepTo(goal: Point, speed: number, dtMs: number, onArrive: () => void): void {
    const step = stepToward(this.pos, goal, speed, dtMs, this.reducedMotion)
    this.pos = step.pos
    if (step.facing !== null) this.facing = step.facing
    if (step.arrived) onArrive()
  }

  private chooseTarget(size: number): void {
    const now = this.env.now()
    if (this.machine.state === 'walk' && this.machine.after === 'inspect') {
      // Go and look at the real thing: the note's row in the explorer or its node in the graph.
      const rect = this.env.inspectTarget?.() ?? null
      if (rect !== null) {
        this.target = clampToViewport(
          { x: rect.right + 6, y: (rect.top + rect.bottom) / 2 - size / 2 },
          size,
          this.env.viewport(),
        )
        return
      }
    }
    if (this.machine.state === 'walk' && this.machine.after === 'hide' && this.hideSpot !== null) {
      this.target = standingAt(this.hideSpot, size)
      return
    }
    if (this.machine.state === 'walk' && this.machine.after === 'toy') {
      const toy = this.ensureToy(size)
      this.toyExpiresAt = now + TOY_LIFETIME_MS
      this.target = this.toyStance(toy, size, toy.x + toy.d / 2 > this.pos.x + size / 2 ? 'right' : 'left')
      return
    }
    if (this.machine.state === 'walk' && this.machine.after === 'sleep') {
      // Sleep in the basket when it is free of the text cursor.
      const basket = this.getBasket()
      if (basket !== null) {
        const spot = basketSleepPosition(basket, size)
        if (!touchesAny(spot, size, this.avoid(now))) {
          this.target = spot
          return
        }
      }
    }
    const vp = this.env.viewport()
    const candidates = restCandidates(vp, size, this.env.floorY())
    this.target = pickRestSpot(candidates, size, this.avoid(now), this.pos, this.env.rng)
  }

  /**
   * A walk to a hiding place or to the ball only makes sense when there is one and the user
   * accepts motion; otherwise the creature just walks to a resting place.
   */
  private checkedWalk(next: MachineState): MachineState {
    if (next.after === 'hide') {
      const size = SIZE_PX[this.settings.size]
      const spots = this.reducedMotion ? [] : (this.env.hideSpots?.(size) ?? [])
      const free = spots.filter((s) => !touchesAny(peekPosition(s, size, 0.5), size, this.avoid(this.env.now())))
      const spot = free[Math.floor(this.env.rng() * free.length)] ?? null
      this.hideSpot = spot
      return spot === null ? { state: 'walk', after: 'idle' } : next
    }
    if (next.after === 'toy' && (this.env.props !== true || this.reducedMotion)) return { state: 'walk', after: 'idle' }
    return next
  }

  /** The creature turns to the window part it is about to slip behind. */
  private enterHiding(): void {
    if (this.hideSpot === null) {
      this.machine = { state: 'idle', after: 'idle' }
      return
    }
    this.facing = this.hideSpot.edge === 'left' ? 'left' : this.hideSpot.edge === 'right' ? 'right' : this.facing
    this.target = null
  }

  /** Stops hiding: the creature stands beside the part again, never on top of it. */
  private leaveHiding(): void {
    if (this.hideSpot !== null) this.pos = standingAt(this.hideSpot, SIZE_PX[this.settings.size])
    this.hideSpot = null
  }

  /** Runs the state machine and handles entering the new state. */
  private dispatch(event: MachineEvent): void {
    const previous = this.machine
    let next = transition(previous, event, this.env.rng)
    if (next === previous) return
    if (previous.state === 'hide' && next.state !== 'hide') this.leaveHiding()
    // After a long game or hide the creature rests a while before it wanders again.
    if ((previous.state === 'hide' || previous.state === 'toy') && next.state === 'idle') {
      this.nextWanderAt = this.env.now() + WANDER_AFTER_MS * (0.5 + this.env.rng())
    }
    if (next.state === 'walk' && previous.state !== 'walk') {
      next = this.checkedWalk(next)
    }
    this.machine = next
    this.stateSince = this.env.now()
    if (next.state === 'hide') this.enterHiding()
    if (next.state === 'walk' && previous.state !== 'walk') {
      this.chooseTarget(SIZE_PX[this.settings.size])
    } else if (next.state === 'remind' && this.pending !== null) {
      this.showBubble(this.pending)
      this.pending = null
    } else if (next.state !== 'walk') {
      this.target = null
    }
    if (next.state === 'remind' && this.pending === null && this.bubble === null) {
      // The reminder was answered or lost while the creature walked: nothing to say.
      this.machine = { state: 'idle', after: 'idle' }
    }
    this.refresh()
  }

  private pollReminders(now: number, typing: boolean): void {
    if (typing || this.bubble !== null || this.pending !== null) return
    if (this.focus?.phase === 'work') return
    const kind = this.scheduler.poll(now)
    if (kind === null) {
      this.pollExtras(now)
      return
    }
    this.saveRuntime()
    if (kind === 'daily') {
      void this.env.isDailyNoteMissing().then((missing) => {
        if (!missing) return
        if (!this.queueReminder({ kind: 'daily', actions: ['open', 'snooze', 'offToday'] })) {
          // Another bubble is open: ask again later instead of losing today's reminder.
          this.scheduler.snooze('daily', this.env.now())
          this.saveRuntime()
        }
      }).catch((err: unknown) => console.warn(`[companion] The daily note check failed (${err instanceof Error ? err.message : String(err)}); no reminder this time`))
      return
    }
    let exerciseId: string | undefined
    if (kind === 'stretch') {
      exerciseId = pickExercise(this.settings.reminders.stretch.disabledExercises, this.env.rng)
      if (exerciseId === undefined) {
        // Every exercise is switched off: nothing to suggest.
        this.scheduler.done('stretch')
        return
      }
    }
    this.queueReminder({
      kind,
      ...(exerciseId !== undefined ? { exerciseId } : {}),
      actions: ['done', 'snooze', 'offToday'],
    })
  }

  /** Reminders beyond the built-in three: the user's own ones. Retried every poll until shown. */
  private pollExtras(now: number): void {
    const due = this.scheduler.pollCustom(now)
    if (due !== null) {
      this.queueReminder({
        kind: 'custom',
        text: due.text,
        customId: due.id,
        actions: ['done', 'snooze', 'offToday'],
      })
      return
    }
    if (this.env.loadOpenTasks && this.scheduler.claimDaily('tasks', this.settings.taskReminder, now)) {
      this.saveRuntime()
      void this.env.loadOpenTasks().then((tasks) => {
        const shown = tasks === null || this.queueReminder({
          kind: 'tasks',
          count: tasks.count,
          path: tasks.path,
          ...(tasks.heading !== null ? { text: tasks.heading } : {}),
          line: tasks.firstLine,
          actions: ['open', 'done'],
        })
        this.settleDaily('tasks', shown)
      }).catch(() => { this.settleDaily('tasks', false) })
      return
    }
    if (this.env.pickNoteOfDay && this.scheduler.claimDaily('noteOfDay', this.settings.noteOfDay, now)) {
      this.saveRuntime()
      void this.env.pickNoteOfDay().then((path) => {
        const shown = path === null || this.queueReminder({ kind: 'noteOfDay', path, actions: ['open', 'done'] })
        this.settleDaily('noteOfDay', shown)
      }).catch(() => { this.settleDaily('noteOfDay', false) })
    }
  }

  private settleDaily(kind: 'tasks' | 'noteOfDay', handled: boolean): void {
    this.scheduler.settleDaily(kind, handled, this.env.now())
    this.saveRuntime()
  }

  /** Hunger while awake, dreams while asleep: rare, and never while the user types or works in focus. */
  private pollThoughts(now: number, typing: boolean): void {
    if (now < this.nextAmbientAt || typing || this.dragging) return
    if (this.bubble !== null || this.pending !== null || this.thought !== null || this.focus?.phase === 'work') return
    const state = this.machine.state
    let kind: ThoughtKind | null = null
    if (state === 'sleep') kind = 'dream'
    else if (state === 'idle' && this.settings.care.enabled && this.isHungry(now)) kind = 'hungry'
    if (kind === null) return
    this.nextAmbientAt = now + AMBIENT_GAP_MS * (1 + this.env.rng())
    this.showThought(kind)
  }

  private isHungry(now: number): boolean {
    return moodLevel(this.progress.mood) === 'low' || now - Math.max(this.lastFeedAt, this.startedAt) >= HUNGER_AFTER_MS
  }

  /** Shows a thought bubble unless a speech bubble (a reminder, a goal, ...) is open or waiting. */
  private showThought(kind: ThoughtKind): void {
    if (!this.settings.enabled || this.bubble !== null || this.pending !== null) return
    const variant = Math.min(THOUGHT_VARIANTS - 1, Math.floor(this.env.rng() * THOUGHT_VARIANTS))
    this.thought = { id: this.nextThoughtId++, kind, variant }
    this.thoughtSince = this.env.now()
    this.refresh()
  }

  private expireThought(now: number): void {
    if (this.thought !== null && now - this.thoughtSince >= THOUGHT_MS) this.thought = null
  }

  private queueReminder(bubble: Omit<CompanionBubble, 'id'>): boolean {
    if (this.bubble !== null || this.pending !== null) return false
    this.pending = { ...bubble, id: this.nextBubbleId++ }
    this.dispatch({ type: 'reminderDue' })
    return true
  }

  private showBubble(bubble: Omit<CompanionBubble, 'id'> | CompanionBubble): void {
    this.bubble = 'id' in bubble ? bubble : { ...bubble, id: this.nextBubbleId++ }
    this.thought = null
    if (this.settings.sound.enabled && bubble.kind !== 'words') {
      const happy = bubble.kind === 'goal' || bubble.kind === 'badge'
      this.env.playSound?.(happy ? 'happy' : 'remind', this.settings.sound.volume)
    }
    this.bubbleSince = this.env.now()
    this.refresh()
  }

  private expireBubble(now: number): void {
    if (this.bubble === null) return
    const age = now - this.bubbleSince
    const kind = this.bubble.kind
    // A custom bubble without an id is a plugin's `say`: it goes away by itself like an info bubble.
    const answerable = kind === 'break' || kind === 'stretch' || kind === 'daily' || (kind === 'custom' && this.bubble.customId !== undefined)
    if (!answerable) {
      if (age >= INFO_BUBBLE_MS) this.bubble = null
    } else if (age >= REMINDER_PATIENCE_MS) {
      this.answerBubble('snooze')
    }
  }

  private applyAnswer(kind: ReminderKind, action: BubbleAction, now: number): void {
    if (action === 'snooze') this.scheduler.snooze(kind, now)
    else if (action === 'offToday') this.scheduler.offForToday(kind, now)
    else this.scheduler.done(kind, now)
    this.saveRuntime()
  }

  private saveRuntime(): void {
    this.env.saveRuntime(this.scheduler.getRuntime())
    // What counts as handled today is shared with the user's other devices through the settings.
    if (this.scheduler.drainDoneKeys().length > 0) {
      this.env.saveDone?.(this.scheduler.getDoneToday(this.env.now()))
    }
  }

  private persist(): void {
    if (!this.wordsDirty) return
    this.wordsDirty = false
    this.env.saveWords(this.counter.getState())
  }

  /** Rebuilds the snapshot and notifies subscribers when something visible changed. */
  private refresh(): void {
    const next = this.buildSnapshot(this.env.now())
    const prev = this.snapshot
    if (
      prev.state === next.state &&
      prev.facing === next.facing &&
      prev.size === next.size &&
      prev.scale === next.scale &&
      prev.hidden === next.hidden &&
      prev.interactive === next.interactive &&
      prev.bubble === next.bubble &&
      prev.thought === next.thought &&
      prev.focus === next.focus &&
      prev.mood === next.mood &&
      prev.inBasket === next.inBasket &&
      prev.basketVisible === next.basketVisible
    ) {
      return
    }
    this.snapshot = next
    for (const cb of this.subscribers) cb()
  }

  private buildSnapshot(now: number): CompanionSnapshot {
    const typing = this.isTyping(now)
    const mode = this.settings.whileTyping
    return {
      state: this.machine.state,
      facing: this.facing,
      size: SIZE_PX[this.settings.size],
      scale: typing && mode === 'shrink' ? SHRINK_SCALE : 1,
      hidden: !this.settings.enabled || !this.pageVisible || (typing && mode === 'hide'),
      interactive: RESTING_STATES.includes(this.machine.state) && !(typing && mode !== 'none'),
      bubble: this.bubble,
      thought: this.thought,
      focus: this.focus?.phase ?? null,
      mood: moodLevel(this.progress.mood),
      inBasket: this.isInBasket(),
      basketVisible:
        this.machine.state === 'sleep' || (this.machine.state === 'walk' && this.machine.after === 'sleep'),
    }
  }

  private isInBasket(): boolean {
    if (this.machine.state !== 'sleep') return false
    const basket = this.getBasket()
    if (basket === null) return false
    const spot = basketSleepPosition(basket, SIZE_PX[this.settings.size])
    return Math.hypot(spot.x - this.pos.x, spot.y - this.pos.y) < 4
  }
}
