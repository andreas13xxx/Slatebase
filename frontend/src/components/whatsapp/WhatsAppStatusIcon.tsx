/**
 * WhatsAppStatusIcon — the ticks next to the time of an own message: clock (sending), one grey tick (sent),
 * two grey (delivered), two blue (read, or played for a voice or video message), an alert (not delivered).
 * The colour is never the only information: read and played are also drawn with a bolder stroke, and the state
 * is a tooltip and an accessible name.
 *
 * @module components/whatsapp/WhatsAppStatusIcon
 */
import { Check, CheckCheck, CircleAlert, Clock } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { WhatsAppMessageStatusInfo } from '../../api'
import { statusView } from './message-status'

interface Props {
  status: WhatsAppMessageStatusInfo | undefined
  /** Reason of an `error`. */
  error?: string | undefined
}

const ICONS = { clock: Clock, check: Check, 'check-check': CheckCheck, alert: CircleAlert } as const

export function WhatsAppStatusIcon({ status, error }: Props) {
  const { t } = useTranslation()
  const view = statusView(status)
  if (!view) return null
  const reason = error && error !== 'not_delivered' ? error : t('whatsapp.statusNotDelivered')
  const label = view.tone === 'error' ? t('whatsapp.statusError', { reason }) : t(view.labelKey)
  const Icon = ICONS[view.symbol]
  return (
    <span className={`whatsapp-status whatsapp-status--${view.tone}`} title={label} role="img" aria-label={label}>
      <Icon size={14} strokeWidth={view.tone === 'read' || view.tone === 'played' ? 3 : 2} aria-hidden="true" />
    </span>
  )
}
