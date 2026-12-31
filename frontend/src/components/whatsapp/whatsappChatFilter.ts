/** Filter of the WhatsApp chat list: which chats show, together with the search text. */
import type { WhatsAppChatInfo } from '../../api'

export type WhatsAppChatFilter = 'all' | 'unread' | 'favorites' | 'groups' | 'direct'

export const WHATSAPP_CHAT_FILTERS: readonly WhatsAppChatFilter[] = ['all', 'unread', 'favorites', 'groups', 'direct']

/** Browser-local key for the chosen filter. */
export const WHATSAPP_FILTER_STORAGE_KEY = 'slatebase.whatsapp.chatFilter'

function isFilter(value: unknown): value is WhatsAppChatFilter {
  return typeof value === 'string' && (WHATSAPP_CHAT_FILTERS as readonly string[]).includes(value)
}

/** The remembered filter; `all` when nothing valid is stored or storage is not readable. */
export function loadWhatsAppChatFilter(): WhatsAppChatFilter {
  try {
    const raw = localStorage.getItem(WHATSAPP_FILTER_STORAGE_KEY)
    return isFilter(raw) ? raw : 'all'
  } catch {
    return 'all'
  }
}

export function saveWhatsAppChatFilter(filter: WhatsAppChatFilter): void {
  try {
    localStorage.setItem(WHATSAPP_FILTER_STORAGE_KEY, filter)
  } catch {
    // shortcut: a blocked storage only means the choice is not remembered.
  }
}

/** True when `chat` passes the chip filter (favorites = pinned on the phone). */
export function matchesWhatsAppChatFilter(chat: WhatsAppChatInfo, filter: WhatsAppChatFilter): boolean {
  switch (filter) {
    case 'unread': return chat.unread > 0
    case 'favorites': return chat.pinned
    case 'groups': return chat.isGroup
    case 'direct': return !chat.isGroup
    default: return true
  }
}

/** Chats that pass the chip filter and whose title contains the search text (case-insensitive). */
export function filterWhatsAppChats(
  chats: readonly WhatsAppChatInfo[],
  filter: WhatsAppChatFilter,
  search: string,
  titleOf: (chat: WhatsAppChatInfo) => string,
): WhatsAppChatInfo[] {
  const needle = search.trim().toLowerCase()
  return chats.filter((c) => matchesWhatsAppChatFilter(c, filter) && (needle === '' || titleOf(c).toLowerCase().includes(needle)))
}
