/**
 * Emoji reactions to messages: what is stored, how a change is applied, and how a reaction is read
 * from what Baileys delivers. A reaction is not a message of its own: it is a small list on the
 * message it belongs to, one entry per sender.
 */

import { extractMessageContent, jidNormalizedUser } from '@whiskeysockets/baileys'
import type { WAMessage } from '@whiskeysockets/baileys'
import { isConversationJid, timestampOf } from './normalize.js'
import type { WhatsAppReaction } from './types.js'

/** Longest reaction in UTF-16 units. A family emoji with four skin tones has 19, so 32 leaves room; the one-grapheme rule is the real limit. */
export const MAX_REACTION_CHARS = 32
/** Most reactions kept on one message. */
export const MAX_REACTIONS_PER_MESSAGE = 200

const EMOJI_CHARS = /^[\p{Extended_Pictographic}\p{Emoji_Component}\p{Regional_Indicator}]+$/u
const EMOJI_BASE = /[\p{Extended_Pictographic}\p{Regional_Indicator}]|\u20e3/u

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const PLAIN_KEY = /^[0-9#*]/
const LOOSE_JOINER = /\u200d(?!\p{Extended_Pictographic})/u

/** True for exactly one emoji: no letters, no spaces, no row of emoji. The empty text is not valid (it means "remove"). */
export function isValidReactionEmoji(text: string): boolean {
  if (text.length === 0 || text.length > MAX_REACTION_CHARS || !EMOJI_CHARS.test(text) || !EMOJI_BASE.test(text)) return false
  if (LOOSE_JOINER.test(text)) return false
  if ([...GRAPHEMES.segment(text)].length !== 1) return false
  // A digit, # or * is an emoji only as a keycap (1️⃣).
  return !PLAIN_KEY.test(text) || text.includes('\u20e3')
}

/** The reactions with their senders put on the number's id (a LID that is known by now). */
export function aliasReactionSenders(list: readonly WhatsAppReaction[] | undefined, aliases: Readonly<Record<string, string>>): WhatsAppReaction[] | undefined {
  return list?.map((r) => ({ ...r, sender: aliases[r.sender] ?? r.sender }))
}

/**
 * The list after one sender reacted. An empty `emoji` removes the sender's reaction; otherwise it replaces
 * it. A change older than the one stored is ignored (the same reaction can arrive by two events).
 */
export function applyReaction(list: readonly WhatsAppReaction[] | undefined, change: { sender: string; emoji: string; ts: number }, lastOwnWins = false): WhatsAppReaction[] {
  const current = list ?? []
  const old = current.find((r) => r.sender === change.sender)
  // The own reaction has two clocks (this server, the phone): with `lastOwnWins` the order of arrival decides, not the stamp.
  // shortcut: a late, older own event can bring back a withdrawn reaction; fine until events carry a sequence number.
  if (old && old.ts > change.ts && !(lastOwnWins && change.sender === 'me')) return [...current]
  const rest = current.filter((r) => r.sender !== change.sender)
  if (change.emoji === '') return rest
  if (!old && rest.length >= MAX_REACTIONS_PER_MESSAGE) return rest
  return [...rest, { sender: change.sender, emoji: change.emoji, ts: change.ts }]
}

/** Two lists of one message put together (a chat merge): per sender, the newer reaction wins. */
export function mergeReactions(a: readonly WhatsAppReaction[] | undefined, b: readonly WhatsAppReaction[] | undefined): WhatsAppReaction[] | undefined {
  let out: WhatsAppReaction[] = []
  for (const r of [...(a ?? []), ...(b ?? [])]) out = applyReaction(out, r)
  return out.length > 0 ? out : undefined
}

/** A reaction as read from Baileys. `emoji` is empty when it was taken back. */
export interface IncomingReaction {
  /** The chat as WhatsApp names it (not yet resolved to the number's id). */
  chatId: string
  /** Id of the message that was reacted to. */
  targetId: string
  change: { sender: string; emoji: string; ts: number }
}

type Key = WAMessage['key']

function senderOf(key: Key, chatId: string, resolve: (jid: string) => string): string {
  if (key.fromMe === true) return 'me'
  const who = key.participant ?? key.participantAlt ?? chatId
  const id = jidNormalizedUser(who)
  if (key.participant && key.participantAlt && id.endsWith('@lid') && jidNormalizedUser(key.participantAlt).endsWith('@s.whatsapp.net')) return jidNormalizedUser(key.participantAlt)
  return resolve(id)
}

function build(chatKey: Key, reactionKey: Key, targetId: string | null | undefined, text: string | null | undefined, ts: number, resolve: (jid: string) => string): IncomingReaction | null {
  const raw = chatKey.remoteJid
  if (!isConversationJid(raw) || !targetId) return null
  const emoji = text ?? ''
  if (emoji !== '' && !isValidReactionEmoji(emoji)) return null
  const chatId = jidNormalizedUser(raw)
  const alt = chatKey.remoteJidAlt && jidNormalizedUser(chatKey.remoteJidAlt)
  const canonical = chatId.endsWith('@lid') && alt && alt.endsWith('@s.whatsapp.net') ? alt : resolve(chatId)
  return { chatId: canonical, targetId, change: { sender: senderOf(reactionKey, canonical, resolve), emoji, ts: ts > 0 ? ts : Math.floor(Date.now() / 1000) } }
}

/** The reaction a `reactionMessage` (in `messages.upsert`) carries, or `null` when the message is no reaction. */
export function reactionOfMessage(message: WAMessage, resolve: (jid: string) => string = (jid) => jid): IncomingReaction | null {
  const content = extractMessageContent(message.message ?? undefined)
  const reaction = content?.reactionMessage
  if (!reaction) return null
  const ms = timestampOf(reaction.senderTimestampMs)
  const ts = ms > 0 ? Math.floor(ms / 1000) : timestampOf(message.messageTimestamp)
  return build(message.key, message.key, reaction.key?.id, reaction.text, ts, resolve)
}

/** The reaction of a `messages.reaction` event: `key` is the target message, `reaction.key` the reaction's own. */
export function reactionOfEvent(event: { key: Key; reaction: { key?: Key | null; text?: string | null; senderTimestampMs?: unknown } }, resolve: (jid: string) => string = (jid) => jid): IncomingReaction | null {
  const ms = timestampOf(event.reaction.senderTimestampMs)
  return build(event.key, event.reaction.key ?? event.key, event.key.id, event.reaction.text, Math.floor(ms / 1000), resolve)
}
