/**
 * Daily word counter of the companion.
 *
 * Counts how many words were *added* while writing: the growth of the active
 * document between two observations. Deleting never counts negative, and a jump
 * larger than `MAX_JUMP_WORDS` (a pasted block) is ignored. Switching documents
 * resets the baseline, so opening a long note adds nothing.
 *
 * Only numbers and a date are stored — never any text.
 *
 * @module companion/wordCounter
 */

import { localDate } from './reminders'

/** A single observation that grows by more than this is treated as a paste. */
export const MAX_JUMP_WORDS = 500

/** Persisted state. */
export interface WordCounterState {
  /** Local date the count belongs to. */
  date: string
  count: number
  /** Whether the daily goal was already celebrated on `date`. */
  celebrated: boolean
}

/** Counts written words per day. */
export class DailyWordCounter {
  private state: WordCounterState
  private docKey: string | null = null
  private baseline = 0

  constructor(state?: WordCounterState) {
    this.state = state ?? { date: '', count: 0, celebrated: false }
  }

  /** The state worth persisting. */
  getState(): WordCounterState {
    return this.state
  }

  /** Words written on the given day (resets at local midnight). */
  total(now: number): number {
    this.rollOver(now)
    return this.state.count
  }

  /**
   * Feeds the current word count of the active document.
   *
   * @param docKey - Identifies the document (tab id); a different key resets the baseline.
   * @returns True when this observation changed the count.
   */
  observe(docKey: string | null, words: number, now: number): boolean {
    this.rollOver(now)
    if (docKey === null) {
      this.docKey = null
      return false
    }
    if (docKey !== this.docKey) {
      this.docKey = docKey
      this.baseline = words
      return false
    }
    const delta = words - this.baseline
    this.baseline = words
    if (delta > 0 && delta <= MAX_JUMP_WORDS) {
      this.state.count += delta
      return true
    }
    return false
  }

  /**
   * True exactly once per day, when the goal has just been reached.
   * Call after `observe`.
   */
  takeGoalReached(goal: number, now: number): boolean {
    this.rollOver(now)
    if (this.state.celebrated || this.state.count < goal) return false
    this.state.celebrated = true
    return true
  }

  private rollOver(now: number): void {
    const today = localDate(now)
    if (this.state.date !== today) {
      this.state = { date: today, count: 0, celebrated: false }
    }
  }
}
