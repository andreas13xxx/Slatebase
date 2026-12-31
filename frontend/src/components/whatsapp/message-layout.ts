/**
 * Pure helpers for the message rows of the WhatsApp view: which avatar slot a message gets, and the
 * colour of an initial. Kept out of the .tsx files so they can be tested alone.
 *
 * @module components/whatsapp/message-layout
 */
import type { WhatsAppMessageInfo } from '../../api'

/** `avatar`: show the sender's picture; `spacer`: keep the column empty; `none`: no avatar column at all. */
export type AvatarSlot = 'avatar' | 'spacer' | 'none'

/**
 * The avatar slot of `messages[index]`. Only incoming messages of a group get one (in a one-to-one chat the
 * header already shows the person; own messages have none). Within a run of messages of the same sender the
 * last one shows the picture and the ones before keep a spacer of the same width.
 */
export function avatarSlot(messages: readonly WhatsAppMessageInfo[], index: number, isGroup: boolean): AvatarSlot {
  const message = messages[index]
  if (!isGroup || !message || message.fromMe) return 'none'
  const next = messages[index + 1]
  const endsRun = !next || next.fromMe || next.sender !== message.sender
  return endsRun ? 'avatar' : 'spacer'
}

/** A stable hue (0-359) for a sender id, so the same person keeps the same colour. */
export function senderHue(sender: string): number {
  let hash = 0
  for (const ch of sender) hash = (hash * 31 + ch.codePointAt(0)!) % 360
  return hash
}

/** The key a sender's colour is derived from: the display name when known (stable across LID and number), else the id. */
export function senderColorKey(sender: string, senderName?: string): string {
  return senderName !== undefined && senderName !== '' ? senderName : sender
}
