/**
 * Shared types of the companion feature.
 *
 * @module companion/types
 */

/** What the creature is doing. */
export type CompanionState = 'idle' | 'walk' | 'sleep' | 'play' | 'inspect' | 'happy' | 'remind' | 'hide' | 'toy'

/** A point in window (viewport) pixels. */
export interface Point {
  x: number
  y: number
}

/** A rectangle in window (viewport) pixels. */
export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Kinds of reminder the creature can deliver. */
export type ReminderKind = 'break' | 'stretch' | 'daily'

/** What a speech bubble is about. */
export type BubbleKind =
  | ReminderKind
  | 'goal'
  | 'words'
  | 'custom'
  | 'tasks'
  | 'noteOfDay'
  | 'focusBreak'
  | 'focusWork'
  | 'badge'

/** Buttons a speech bubble can offer. */
export type BubbleAction = 'done' | 'snooze' | 'offToday' | 'open'

/** A speech bubble next to the creature. Text is resolved from i18n by the view. */
export interface CompanionBubble {
  /** Increases with every new bubble; lets the view tell two bubbles apart. */
  id: number
  kind: BubbleKind
  /** Exercise id (`exercises.ts`) a break or stretch bubble suggests. */
  exerciseId?: string
  /** Words written today (goal / words bubbles). */
  words?: number
  /** Daily word goal (goal / words bubbles). */
  goal?: number
  /** The user's own text (custom reminders) — shown as written, never translated. */
  text?: string
  /** Id of the own reminder the bubble belongs to. */
  customId?: string
  /** Vault path a click on "open" leads to (daily note, note of the day). */
  path?: string
  /** 0-based line to jump to (first open task). */
  line?: number
  /** Number of open tasks (tasks bubble) or of days (badge bubble). */
  count?: number
  /** Badge id (badge bubble). */
  badgeId?: string
  actions: BubbleAction[]
}

/** What a thought bubble (a quiet, button-less reaction) is about. */
export type ThoughtKind = 'hungry' | 'purr' | 'dream' | 'fed' | 'full' | 'focusStart' | 'focusEnd'

/** A thought bubble: shown for a few seconds, takes no input and no focus. Text comes from i18n. */
export interface CompanionThought {
  /** Increases with every new thought; lets the view tell two thoughts apart. */
  id: number
  kind: ThoughtKind
  /** Which of the text variants of this kind to show (see `thoughts.ts`). */
  variant: number
}

/** Everything the view needs to draw one frame. */
export interface CompanionSnapshot {
  state: CompanionState
  facing: 'left' | 'right'
  /** Edge length of the creature box in pixels (before `scale`). */
  size: number
  /** 1 normally, smaller while the user types and the setting says "shrink". */
  scale: number
  /** True while the setting says "hide" and the user types, or the tab is hidden. */
  hidden: boolean
  /** Whether the creature takes mouse input (resting states only). */
  interactive: boolean
  bubble: CompanionBubble | null
  /** The thought bubble, or null; never shown together with a speech bubble. */
  thought: CompanionThought | null
  /** Phase of a running focus session, or null. */
  focus: 'work' | 'break' | null
  /** How content the creature is; the drawing reacts (tail speed). */
  mood: 'low' | 'ok' | 'high'
  /** Whether the creature lies in its basket (the front rim is then drawn over it). */
  inBasket: boolean
  /** Whether the basket is shown: only while the creature sleeps or walks to sleep. */
  basketVisible: boolean
}

/** A place where the creature can hide behind a part of the window. */
export interface HideSpot {
  /** Which side of the window part the creature is on: `left` = the part is left of it. */
  edge: 'left' | 'right' | 'bottom'
  /** Coordinate of the edge line: x for `left`/`right`, y for `bottom`. */
  line: number
  /** The other coordinate of the creature box (y for `left`/`right`, x for `bottom`). */
  along: number
}

/** The creature's basket on the floor (window pixels). */
export interface BasketRect {
  x: number
  y: number
  w: number
  h: number
}

/** The ball of yarn. */
export interface ToyState {
  x: number
  /** Top of the ball. */
  y: number
  /** Diameter in pixels. */
  d: number
  /** Rotation in degrees, follows the rolling. */
  rot: number
}

/** Events that move the state machine. */
export type MachineEvent =
  | { type: 'typing' }
  | { type: 'input' }
  | { type: 'sleepy' }
  | { type: 'wander' }
  | { type: 'arrived' }
  | { type: 'timeout' }
  | { type: 'noteSaved' }
  | { type: 'noteCreated' }
  | { type: 'pointerMoved' }
  | { type: 'poke' }
  | { type: 'reminderDue' }
  | { type: 'reminderDone' }
