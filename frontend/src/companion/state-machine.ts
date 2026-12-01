/**
 * State machine of the companion — a pure function, no DOM, no timers.
 *
 * `after` is where the creature goes next once the current state finishes
 * (arrival for `walk`, the timeout for timed states). The controller owns time
 * and position; this module only decides what follows what.
 *
 * @module companion/state-machine
 */

import type { CompanionState, MachineEvent } from './types'

/** Machine state: the current state plus the follow-up. */
export interface MachineState {
  state: CompanionState
  after: CompanionState
}

/** Initial machine state. */
export const INITIAL_MACHINE_STATE: MachineState = { state: 'idle', after: 'idle' }

/** States the creature is resting in (it takes mouse input there). */
export const RESTING_STATES: readonly CompanionState[] = ['idle', 'sleep', 'remind']

/** How long each timed state lasts, in milliseconds. */
export const STATE_DURATION_MS: Partial<Record<CompanionState, number>> = {
  happy: 1500,
  play: 2500,
  inspect: 3000,
}

/** Chance that a pointer movement makes an idle creature play. */
export const PLAY_CHANCE = 0.15

/** On the way to show a reminder: nothing else may replace the follow-up state. */
function isWalkingToReminder(m: MachineState): boolean {
  return m.state === 'walk' && m.after === 'remind'
}

/**
 * Computes the next machine state.
 *
 * @param rng - Random source in [0, 1); injected so tests are deterministic.
 */
export function transition(m: MachineState, event: MachineEvent, rng: () => number): MachineState {
  const { state } = m
  switch (event.type) {
    case 'typing':
    case 'input':
      return state === 'sleep' ? { state: 'idle', after: 'idle' } : m

    case 'sleepy':
      // A reminder or an animation in progress wins over falling asleep.
      if (state === 'remind' || state === 'happy' || state === 'inspect') return m
      if (state === 'sleep') return m
      // On the way to a reminder: arriving there matters more than a nap.
      if (state === 'walk' && m.after === 'remind') return m
      return { state: 'walk', after: 'sleep' }

    case 'wander':
      return state === 'idle' ? { state: 'walk', after: 'idle' } : m

    case 'arrived':
      return state === 'walk' ? { state: m.after, after: 'idle' } : m

    case 'timeout':
      return state === 'happy' || state === 'play' || state === 'inspect'
        ? { state: 'idle', after: 'idle' }
        : m

    case 'noteSaved':
      return state === 'remind' || isWalkingToReminder(m) ? m : { state: 'happy', after: 'idle' }

    case 'noteCreated':
      return state === 'remind' || isWalkingToReminder(m) ? m : { state: 'walk', after: 'inspect' }

    case 'pointerMoved':
      return state === 'idle' && rng() < PLAY_CHANCE ? { state: 'play', after: 'idle' } : m

    case 'poke':
      return state === 'remind' || state === 'walk' ? m : { state: 'happy', after: 'idle' }

    case 'reminderDue':
      return { state: 'walk', after: 'remind' }

    case 'reminderDone':
      return state === 'remind' ? { state: 'idle', after: 'idle' } : m
  }
}
