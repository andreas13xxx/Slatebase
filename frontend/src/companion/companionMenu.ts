/**
 * Entries of the companion's context menu — pure, so the labels and the
 * enabled/disabled logic can be tested without rendering.
 *
 * @module companion/companionMenu
 */

import type { ContextMenuItem } from '../components/ContextMenu'
import type { TranslateFn } from '../i18n'

/** Ids of the entries that do something. */
export type CompanionMenuAction = 'feed' | 'pet' | 'focus' | 'off'

/** What the menu needs to know about the creature. */
export interface CompanionMenuInput {
  /** `settings.care.enabled`: without care there is no feeding and no petting. */
  careEnabled: boolean
  /** Milliseconds until the creature can be fed again (0 = now). */
  feedCooldownMs: number
  /** Running focus session, or null. */
  focus: { phase: 'work' | 'break'; remainingMs: number } | null
}

const minutes = (ms: number): string => String(Math.max(1, Math.ceil(ms / 60_000)))

/** Builds the menu entries: feed, pet, focus session, switch off. */
export function buildCompanionMenu(input: CompanionMenuInput, t: TranslateFn): ContextMenuItem[] {
  const items: ContextMenuItem[] = []
  if (input.careEnabled) {
    const waiting = input.feedCooldownMs > 0
    items.push(
      {
        id: 'feed',
        label: waiting ? t('companion.menu.feedWait', { minutes: minutes(input.feedCooldownMs) }) : t('companion.menu.feed'),
        disabled: waiting,
      },
      { id: 'pet', label: t('companion.menu.pet') },
      { id: 'sep-care', label: '', separator: true },
    )
  }
  if (input.focus !== null) {
    items.push({
      id: 'focus-info',
      label: t(input.focus.phase === 'work' ? 'companion.menu.focusWork' : 'companion.menu.focusBreak', {
        minutes: minutes(input.focus.remainingMs),
      }),
      disabled: true,
    })
  }
  items.push(
    { id: 'focus', label: t(input.focus === null ? 'companion.menu.focusStart' : 'companion.menu.focusStop') },
    { id: 'sep-off', label: '', separator: true },
    { id: 'off', label: t('companion.menu.off') },
  )
  return items
}
