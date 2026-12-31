/**
 * WhatsAppReactionBar — the row of quick emojis at the top of the message menu, with "more" for the
 * emoji panel. A click on the emoji the user already used takes the reaction back. When sending is not
 * possible the buttons are disabled and the reason is shown.
 *
 * @module components/whatsapp/WhatsAppReactionBar
 */
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { QUICK_REACTIONS } from './reactions'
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
  const pick = (emoji: string) => onReact(emoji === own ? '' : emoji)
  return (
    <div className="whatsapp-reactbar" role="group" aria-label={t('whatsapp.reactBar')}>
      <div className="whatsapp-reactbar__row">
        {QUICK_REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className={`whatsapp-reactbar__btn${emoji === own ? ' whatsapp-reactbar__btn--own' : ''}`}
            aria-label={emoji}
            aria-pressed={emoji === own}
            disabled={!canSend}
            onClick={() => pick(emoji)}
          >
            {emoji}
          </button>
        ))}
        <button type="button" className="whatsapp-reactbar__btn" aria-label={t('whatsapp.reactMore')} aria-expanded={more} disabled={!canSend} onClick={() => setMore((v) => !v)}>
          <Plus size={14} aria-hidden="true" />
        </button>
      </div>
      {!canSend && <p className="whatsapp-reactbar__hint">{t('whatsapp.reactNotConnected')}</p>}
      {more && canSend && <WhatsAppEmojiPicker onPick={pick} onClose={() => setMore(false)} />}
    </div>
  )
}
