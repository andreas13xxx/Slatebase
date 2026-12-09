/**
 * Thought bubble of the companion: a quiet reaction (hunger, purring, dreams,
 * focus messages). Unlike the speech bubble it has no buttons, takes no mouse
 * input and no focus, and goes away by itself. Screen readers get it as a
 * polite status message.
 *
 * @module companion/CompanionThought
 */

import { useTranslation } from '../i18n'
import { thoughtKey } from './thoughts'
import type { CompanionThought as ThoughtData } from './types'

/** Props of {@link CompanionThought}. */
export interface CompanionThoughtProps {
  thought: ThoughtData
  name: string
  /** Whether the bubble sits above or below the creature. */
  vertical: 'above' | 'below'
  /** Which edge of the creature the bubble lines up with. */
  horizontal: 'start' | 'end'
}

/** The thought bubble. */
export function CompanionThought({ thought, name, vertical, horizontal }: CompanionThoughtProps) {
  const { t } = useTranslation()
  return (
    <div
      className={`companion-thought companion-thought--${vertical} companion-thought--${horizontal}`}
      data-kind={thought.kind}
      role="status"
      aria-live="polite"
    >
      <span className="companion-visually-hidden">{`${name}: `}</span>
      {t(thoughtKey(thought.kind, thought.variant))}
    </div>
  )
}
