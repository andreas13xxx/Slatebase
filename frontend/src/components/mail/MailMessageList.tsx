/** MailMessageList — the message column: rows with a checkbox for multi-select and a button that opens the mail. */

import { useCallback, type KeyboardEvent } from 'react'
import { Paperclip } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { MailSummaryInfo } from '../../api'

export interface MailMessageListProps {
  messages: MailSummaryInfo[]
  selectedUid: number | null
  checked: ReadonlySet<number>
  onOpen: (uid: number) => void
  onToggleChecked: (uid: number) => void
}

function senderName(from: string): string {
  const quoted = /^"([^"]*)"/.exec(from)
  if (quoted?.[1]) return quoted[1]
  const angle = /^(.*?)\s*<[^>]*>$/.exec(from)
  return angle?.[1] ? angle[1] : from
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const now = new Date()
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: '2-digit' })
}

export function MailMessageList({ messages, selectedUid, checked, onOpen, onToggleChecked }: MailMessageListProps) {
  const { t } = useTranslation()

  // Arrow keys move through the list and open the neighbour, like a mail client.
  const handleKeyDown = useCallback((event: KeyboardEvent<HTMLUListElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const target = event.target as HTMLElement
    if (!target.classList.contains('mail-row__main')) return
    event.preventDefault()
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.mail-row__main'))
    const next = buttons[buttons.indexOf(target as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    next.focus()
    const uid = Number(next.dataset['uid'])
    if (Number.isInteger(uid)) onOpen(uid)
  }, [onOpen])

  return (
    // eslint-disable-next-line jsx-a11y-x/no-noninteractive-element-interactions -- arrow keys bubble up from the row buttons
    <ul className="mail-list" role="list" onKeyDown={handleKeyDown}>
      {messages.map((m) => {
        const subject = m.subject || t('mailView.noSubject')
        return (
          <li key={m.uid} className="mail-row" data-selected={m.uid === selectedUid || undefined} data-unread={!m.seen || undefined}>
            <input
              type="checkbox"
              className="mail-row__check"
              checked={checked.has(m.uid)}
              onChange={() => onToggleChecked(m.uid)}
              aria-label={t('mailView.selectMail', { subject })}
            />
            <button
              type="button"
              className="mail-row__main"
              data-uid={m.uid}
              aria-current={m.uid === selectedUid ? 'true' : undefined}
              onClick={() => onOpen(m.uid)}
            >
              <span className="mail-row__top">
                <span className="mail-row__from">{senderName(m.from) || t('mailView.noSender')}</span>
                <span className="mail-row__date">{formatDate(m.date)}</span>
              </span>
              <span className="mail-row__subject">{subject}</span>
              <span className="mail-row__badges">
                {!m.seen && <span className="mail-badge mail-badge--unread">{t('mailView.unreadBadge')}</span>}
                {m.imported && <span className="mail-badge mail-badge--imported">{t('mailView.importedBadge')}</span>}
                {m.hasAttachment && <Paperclip size={12} aria-label={t('mailView.attachmentBadge')} role="img" />}
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
