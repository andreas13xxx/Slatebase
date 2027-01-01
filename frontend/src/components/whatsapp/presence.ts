/** Text for a person's presence in the chat header: "online", or when they were last seen. */
import type { WhatsAppPresenceInfo } from '../../api'

type Translate = (key: 'whatsapp.presence.online' | 'whatsapp.presence.lastSeenToday' | 'whatsapp.presence.lastSeenYesterday' | 'whatsapp.presence.lastSeenOn', params?: Record<string, string | number>) => string

/** Empty when nothing is known (the person hides it, or WhatsApp has not answered yet). `now` is injectable for tests. */
export function presenceText(presence: WhatsAppPresenceInfo | null, t: Translate, now: Date = new Date()): string {
  if (presence === null) return ''
  if (presence.online) return t('whatsapp.presence.online')
  if (presence.lastSeen === null) return ''
  const seen = new Date(presence.lastSeen * 1000)
  const time = seen.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((startOfDay(now) - startOfDay(seen)) / 86_400_000)
  if (days <= 0) return t('whatsapp.presence.lastSeenToday', { time })
  if (days === 1) return t('whatsapp.presence.lastSeenYesterday', { time })
  return t('whatsapp.presence.lastSeenOn', { date: seen.toLocaleDateString(), time })
}
