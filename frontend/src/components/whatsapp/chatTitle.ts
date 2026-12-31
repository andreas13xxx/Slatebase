import type { WhatsAppChatInfo } from '../../api'

type Translate = (key: 'whatsapp.unknownContact' | 'whatsapp.unknownGroup') => string

/** Country codes with a plain "+CC rest" shape; shortcut: others are shown as "+digits" unsplit, add a code when needed. */
const COUNTRY_CODES = ['49', '43', '41', '44', '33', '39', '34', '31', '32', '48', '90', '1', '7']

/** A phone number as "+49 151 2345678"; null when the digits do not look like a number. */
export function formatPhone(digits: string): string | null {
  if (!/^\d{7,15}$/.test(digits)) return null
  const cc = COUNTRY_CODES.find((c) => digits.startsWith(c))
  if (!cc) return `+${digits}`
  const rest = digits.slice(cc.length)
  return rest.length > 6 ? `+${cc} ${rest.slice(0, 3)} ${rest.slice(3)}` : `+${cc} ${rest}`
}

/** The name to show for a chat: its name, else the readable number, else a short placeholder (never a long LID). */
export function chatTitleOf(chat: Pick<WhatsAppChatInfo, 'id' | 'name' | 'isGroup'>, t: Translate): string {
  if (chat.name !== '') return chat.name
  if (chat.isGroup || chat.id.endsWith('@g.us')) return t('whatsapp.unknownGroup')
  if (chat.id.endsWith('@s.whatsapp.net')) {
    const phone = formatPhone(chat.id.split('@')[0] ?? '')
    if (phone) return phone
  }
  return t('whatsapp.unknownContact')
}

/** True when the lowercase needle is in the title, or its digits are in the id's digits (so "4915" finds "+49 151 ..."). */
export function matchesFilter(chat: Pick<WhatsAppChatInfo, 'id' | 'name' | 'isGroup'>, needle: string, t: Translate): boolean {
  return chatTitleOf(chat, t).toLowerCase().includes(needle) || idDigitsMatch(chat, needle)
}

/** True when the needle is a number (spaces, +, brackets, dashes ignored) found in the digits of the chat id. */
export function idDigitsMatch(chat: Pick<WhatsAppChatInfo, 'id'>, needle: string): boolean {
  const digits = needle.replace(/[\s+()-]/g, '')
  return /^\d+$/.test(digits) && (chat.id.split('@')[0] ?? '').includes(digits)
}
