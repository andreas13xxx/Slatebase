import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import './SettingUI.css'

export interface SettingSectionProps {
  /** Card heading, rendered as h3. Omit for a card with no title (rare). */
  title?: string
  /** Optional explanatory text shown under the title. */
  description?: string
  /** Visual variant — danger tints the border for destructive sections. */
  variant?: 'default' | 'danger'
  /** Lets the user fold the card to its heading. Needs a `title`. Use it to keep long pages on one screen. */
  collapsible?: boolean
  /** Whether a collapsible card starts unfolded. Defaults to true. */
  defaultOpen?: boolean
  /** Unfolds a collapsible card (and keeps it unfolded) while true, e.g. when it holds a field with an error. */
  forceOpen?: boolean
  children: ReactNode
  className?: string
}

/**
 * SettingSection — the single card container used across all settings tabs.
 * Groups related controls under one bordered surface with consistent spacing.
 * With `collapsible` the heading becomes a disclosure button that folds the body.
 */
export function SettingSection({ title, description, variant = 'default', collapsible = false, defaultOpen = true, forceOpen = false, children, className }: SettingSectionProps) {
  const [folded, setFolded] = useState(!defaultOpen)
  const open = forceOpen || !folded
  const setOpen = (next: boolean | ((prev: boolean) => boolean)): void => {
    setFolded((prevFolded) => !(typeof next === 'function' ? next(!prevFolded) : next))
  }
  const bodyId = useId()
  const foldable = collapsible && title !== undefined
  const classes = ['setting-section']
  if (variant === 'danger') classes.push('setting-section--danger')
  if (foldable && !open) classes.push('setting-section--collapsed')
  if (className) classes.push(className)

  return (
    <section className={classes.join(' ')}>
      {title !== undefined && (
        <h3 className="setting-section__title">
          {foldable ? (
            <button
              type="button"
              className="setting-section__toggle"
              aria-expanded={open}
              aria-controls={bodyId}
              onClick={() => { setOpen((prev) => !prev) }}
            >
              {open ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
              {title}
            </button>
          ) : title}
        </h3>
      )}
      {description !== undefined && (!foldable || open) && <p className="setting-section__description">{description}</p>}
      <div id={bodyId} className="setting-section__body" hidden={foldable && !open}>{children}</div>
    </section>
  )
}
