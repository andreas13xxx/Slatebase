/**
 * Stretch and relaxation exercises the creature can suggest.
 *
 * Only ids live here; the wording is in the translation files under
 * `companion.exercises.<id>`, so German and English stay in step.
 *
 * @module companion/exercises
 */

import type { TranslationKey } from '../i18n'

/** Ids of all built-in exercises. */
export const EXERCISE_IDS = [
  'shoulders',
  'neck',
  'wrists',
  'eyes',
  'breathe',
  'stand',
  'back',
  'water',
] as const

/** One exercise id. */
export type ExerciseId = (typeof EXERCISE_IDS)[number]

/** Translation key of an exercise's text. */
export function exerciseKey(id: string): TranslationKey {
  return `companion.exercises.${id}` as TranslationKey
}

/** Exercises that are not switched off, in a stable order. */
export function enabledExercises(disabled: readonly string[]): ExerciseId[] {
  return EXERCISE_IDS.filter((id) => !disabled.includes(id))
}

/** Picks one enabled exercise, or undefined when the user switched them all off. */
export function pickExercise(disabled: readonly string[], rng: () => number): ExerciseId | undefined {
  const pool = enabledExercises(disabled)
  return pool[Math.floor(rng() * pool.length)]
}
