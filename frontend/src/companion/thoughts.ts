/**
 * Texts of the thought bubbles: three short variants per kind, so the creature
 * does not repeat itself. The controller picks the variant index.
 *
 * @module companion/thoughts
 */

import type { TranslationKey } from '../i18n'
import type { ThoughtKind } from './types'

/** Number of text variants per kind. */
export const THOUGHT_VARIANTS = 3

const THOUGHT_KEYS: Record<ThoughtKind, readonly TranslationKey[]> = {
  hungry: ['companion.thought.hungry1', 'companion.thought.hungry2', 'companion.thought.hungry3'],
  purr: ['companion.thought.purr1', 'companion.thought.purr2', 'companion.thought.purr3'],
  dream: ['companion.thought.dream1', 'companion.thought.dream2', 'companion.thought.dream3'],
  fed: ['companion.thought.fed1', 'companion.thought.fed2', 'companion.thought.fed3'],
  full: ['companion.thought.full1', 'companion.thought.full2', 'companion.thought.full3'],
  focusStart: ['companion.thought.focusStart1', 'companion.thought.focusStart2', 'companion.thought.focusStart3'],
  focusEnd: ['companion.thought.focusEnd1', 'companion.thought.focusEnd2', 'companion.thought.focusEnd3'],
}

/** The i18n key of one variant of a thought. */
export function thoughtKey(kind: ThoughtKind, variant: number): TranslationKey {
  const keys = THOUGHT_KEYS[kind]
  return keys[Math.abs(variant) % keys.length] as TranslationKey
}
