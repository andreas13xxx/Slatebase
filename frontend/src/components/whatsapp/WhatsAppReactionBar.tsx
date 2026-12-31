/**
 * WhatsAppReactionBar — the row of quick emojis at the top of the message menu, with "more" for the
 * emoji panel. A click on the emoji the user already used takes the reaction back. When sending is not
 * possible the buttons are disabled and the reason is shown.
 *
 * @module components/whatsapp/WhatsAppReactionBar
 */
import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { QUICK_REACTIONS, baseEmoji } from './reactions'
import { WhatsAppEmojiPicker } from './WhatsAppEmojiPicker'

interface Props {
  /** The emoji the user reacted with already. */
  own: string | undefined
  canSend: boolean
  /** Called with the chosen emoji; the empty text means "take it back". */
  onReact: (emoji: string) => void
}

export function WhatsAppReactionBar({ own, canSend, onReact }: Props) {
  const { t } = useTranslation()
  const [more, setMore] = useState(false)
  const pick = (emoji: string) => onReact(own !== undefined && baseEmoji(emoji) === baseEmoji(own) ? '' : emoji)
  const isOwn = (emoji: string): boolean => own !== undefined && baseEmoji(emoji) === baseEmoji(own)
  // Roving tabindex: one button of the row is a tab stop, the arrow keys move between them.
  const [active, setActive] = useState(0)
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const count = QUICK_REACTIONS.length + 1
  const onRowKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const target = e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : (active + step + count) % count
    if (step === 0 && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    setActive(target)
    buttons.current[target]?.focus()
  }
  return (
    <div className="whatsapp-reactbar" role="group" aria-label={t('whatsapp.reactBar')}>
      <div className="whatsapp-reactbar__row" role="presentation" onKeyDown={onRowKeyDown}>
        {QUICK_REACTIONS.map((emoji, i) => (
          <button
            key={emoji}
            ref={(el) => { buttons.current[i] = el }}
            tabIndex={i === active ? 0 : -1}
            onFocus={() => setActive(i)}
            type="button"
            className={`whatsapp-reactbar__btn${isOwn(emoji) ? ' whatsapp-reactbar__btn--own' : ''}`}
            aria-label={emoji}
            aria-pressed={isOwn(emoji)}
            disabled={!canSend}
            onClick={() => pick(emoji)}
          >
            {emoji}
          </button>
        ))}
        <button type="button" ref={(el) => { buttons.current[QUICK_REACTIONS.length] = el }} tabIndex={active === QUICK_REACTIONS.length ? 0 : -1} onFocus={() => setActive(QUICK_REACTIONS.length)} className="whatsapp-reactbar__btn" aria-label={t('whatsapp.reactMore')} aria-expanded={more} disabled={!canSend} onClick={() => setMore((v) => !v)}>
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
      {!canSend && <p className="whatsapp-reactbar__hint">{t('whatsapp.reactNotConnected')}</p>}
      {more && canSend && <WhatsAppEmojiPicker onPick={pick} onClose={() => setMore(false)} />}
    </div>
  )
}
