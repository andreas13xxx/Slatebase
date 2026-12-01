/**
 * Resolves a speech bubble's message in the current language.
 *
 * Kept out of `CompanionBubble.tsx` so that file exports only a component
 * (react-refresh).
 *
 * @module companion/useBubbleText
 */

import { useTranslation } from '../i18n'
import type { TranslationKey } from '../i18n'
import { exerciseKey } from './exercises'
import type { CompanionBubble as BubbleData } from './types'

const TEXT_KEYS: Record<BubbleData['kind'], TranslationKey> = {
  break: 'companion.bubble.break',
  stretch: 'companion.bubble.stretch',
  daily: 'companion.bubble.daily',
  goal: 'companion.bubble.goal',
  words: 'companion.bubble.words',
}

/** Resolves the bubble's message in the current language. */
export function useBubbleText(bubble: BubbleData, name: string): string {
  const { t } = useTranslation()
  const exercise = bubble.exerciseId === undefined ? '' : t(exerciseKey(bubble.exerciseId))
  return t(TEXT_KEYS[bubble.kind], {
    name,
    exercise,
    words: String(bubble.words ?? 0),
    goal: String(bubble.goal ?? 0),
  })
}
