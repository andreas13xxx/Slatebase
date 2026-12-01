/**
 * Speech bubble of the companion: text from i18n plus the answer buttons.
 *
 * The bubble can be operated with the keyboard (Tab to the buttons, Enter to
 * answer, Escape to snooze). It never takes focus by itself, so typing in the
 * editor is not interrupted.
 *
 * @module companion/CompanionBubble
 */

import { useTranslation } from '../i18n'
import type { TranslationKey } from '../i18n'
import { useBubbleText } from './useBubbleText'
import type { BubbleAction, CompanionBubble as BubbleData } from './types'

/** Props of {@link CompanionBubble}. */
export interface CompanionBubbleProps {
  bubble: BubbleData
  name: string
  /** Whether the bubble sits above or below the creature. */
  vertical: 'above' | 'below'
  /** Which edge of the creature the bubble lines up with. */
  horizontal: 'start' | 'end'
  onAnswer: (action: BubbleAction) => void
}

const ACTION_LABELS: Record<BubbleAction, TranslationKey> = {
  done: 'companion.action.done',
  snooze: 'companion.action.snooze',
  offToday: 'companion.action.offToday',
  open: 'companion.action.open',
}

/** The bubble with its buttons. */
export function CompanionBubble({ bubble, name, vertical, horizontal, onAnswer }: CompanionBubbleProps) {
  const { t } = useTranslation()
  const text = useBubbleText(bubble, name)

  return (
    <div
      className={`companion-bubble companion-bubble--${vertical} companion-bubble--${horizontal}`}
      role="group"
      aria-label={name}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onAnswer(bubble.actions.includes('snooze') ? 'snooze' : 'done')
        }
      }}
    >
      <span className="companion-bubble__name">{name}</span>
      <span>{text}</span>
      <div className="companion-bubble__actions">
        {bubble.actions.map((action, index) => (
          <button
            key={action}
            type="button"
            className={index === 0 ? 'companion-bubble__btn companion-bubble__btn--primary' : 'companion-bubble__btn'}
            onClick={() => { onAnswer(action) }}
          >
            {t(ACTION_LABELS[action])}
          </button>
        ))}
      </div>
    </div>
  )
}
