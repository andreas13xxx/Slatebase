/**
 * What the ticks of an own message mean: which state shows which symbol and which words (tooltip and
 * screen reader). Kept apart from the component so the component file only exports the component.
 *
 * @module components/whatsapp/message-status
 */
import type { WhatsAppMessageStatusInfo } from '../../api'

/** The symbols: a clock, one tick, two ticks, an alert. */
export type StatusSymbol = 'clock' | 'check' | 'check-check' | 'alert'

export interface StatusView {
  symbol: StatusSymbol
  /** Part of the CSS class: the colour comes from it. */
  tone: WhatsAppMessageStatusInfo
  /** Translation key of the words. */
  labelKey: 'whatsapp.statusPending' | 'whatsapp.statusSent' | 'whatsapp.statusDelivered' | 'whatsapp.statusRead' | 'whatsapp.statusPlayed' | 'whatsapp.statusError'
}

const VIEWS: Record<WhatsAppMessageStatusInfo, StatusView> = {
  pending: { symbol: 'clock', tone: 'pending', labelKey: 'whatsapp.statusPending' },
  sent: { symbol: 'check', tone: 'sent', labelKey: 'whatsapp.statusSent' },
  delivered: { symbol: 'check-check', tone: 'delivered', labelKey: 'whatsapp.statusDelivered' },
  read: { symbol: 'check-check', tone: 'read', labelKey: 'whatsapp.statusRead' },
  played: { symbol: 'check-check', tone: 'played', labelKey: 'whatsapp.statusPlayed' },
  error: { symbol: 'alert', tone: 'error', labelKey: 'whatsapp.statusError' },
}

/** The view of a state, or `null` when the state is not known (nothing is shown, nothing is guessed). */
export function statusView(status: WhatsAppMessageStatusInfo | undefined): StatusView | null {
  return status ? VIEWS[status] : null
}
