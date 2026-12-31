/**
 * WhatsAppReactions — the small emoji chips under a message bubble: one chip per emoji with its count.
 * The title and the label name who reacted; the user's own reaction is highlighted.
 *
 * @module components/whatsapp/WhatsAppReactions
 */
import { useTranslation } from '../../i18n'
import type { WhatsAppReactionInfo } from '../../api'
import { groupReactions } from './reactions'

interface Props {
  reactions: readonly WhatsAppReactionInfo[] | undefined
  /** The name to show for a sender id (`me` is handled here). */
  nameOf: (sender: string) => string
}

export function WhatsAppReactions({ reactions, nameOf }: Props) {
  const { t } = useTranslation()
  const chips = groupReactions(reactions)
  if (chips.length === 0) return null
  return (
    <ul className="whatsapp-reactions" aria-label={t('whatsapp.reactions')}>
      {chips.map((chip) => {
        const names = chip.senders.map((s) => (s === 'me' ? t('whatsapp.reactionYou') : nameOf(s))).join(', ')
        const label = t('whatsapp.reactionLabel', { emoji: chip.emoji, names })
        return (
          <li key={chip.emoji} className={`whatsapp-reaction${chip.mine ? ' whatsapp-reaction--mine' : ''}`} title={names}>
            <span aria-hidden="true">{chip.emoji}{chip.count > 1 ? ` ${chip.count}` : ''}</span>
            <span className="whatsapp-reaction__names">{label}</span>
          </li>
        )
      })}
    </ul>
  )
}
