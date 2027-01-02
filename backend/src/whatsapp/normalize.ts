/**
 * Turns a message as Baileys delivers it into the small record Slatebase stores. Only what the view
 * and the import need is kept: who, when, what kind, and the text. Media bodies are never downloaded.
 */

import { BufferJSON, extractMessageContent, proto, getContentType, isJidBroadcast, isJidNewsletter, jidNormalizedUser } from '@whiskeysockets/baileys'
import type { WAMessage } from '@whiskeysockets/baileys'
import { isJpeg } from './media.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppMediaRef, WhatsAppMessage, WhatsAppMessageKind } from './types.js'

const KIND_BY_CONTENT: Record<string, WhatsAppMessageKind> = {
  conversation: 'text',
  extendedTextMessage: 'text',
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  documentWithCaptionMessage: 'document',
  stickerMessage: 'sticker',
  locationMessage: 'location',
  liveLocationMessage: 'location',
  contactMessage: 'contact',
  contactsArrayMessage: 'contact',
}

/** A chat id that is a real conversation: not the status feed, not a broadcast list, not a channel. */
export function isConversationJid(jid: string | null | undefined): jid is string {
  if (!jid) return false
  if (jid === 'status@broadcast') return false
  return !isJidBroadcast(jid) && !isJidNewsletter(jid)
}

/** Epoch seconds of a Baileys timestamp (a number or a protobuf `Long`). */
export function timestampOf(value: unknown): number {
  if (typeof value === 'number') return value
  if (value !== null && typeof value === 'object' && 'toNumber' in value && typeof (value as { toNumber: unknown }).toNumber === 'function') {
    return (value as { toNumber: () => number }).toNumber()
  }
  return 0
}

/**
 * The LID/number pairs a message key names: `remoteJid` with `remoteJidAlt` (the chat) and
 * `participant` with `participantAlt` (the sender in a group). Baileys 7 sets the Alt field to the
 * other address of the same person.
 */
export function lidPairsOf(key: WAMessage['key']): Array<{ lid: string; pn: string }> {
  const out: Array<{ lid: string; pn: string }> = []
  for (const [a, b] of [[key.remoteJid, key.remoteJidAlt], [key.participant, key.participantAlt]] as const) {
    if (!a || !b) continue
    const [x, y] = [jidNormalizedUser(a), jidNormalizedUser(b)]
    if (x.endsWith('@lid') && y.endsWith('@s.whatsapp.net')) out.push({ lid: x, pn: y })
    else if (y.endsWith('@lid') && x.endsWith('@s.whatsapp.net')) out.push({ lid: y, pn: x })
  }
  return out
}

/** A later change a protocol message brings: the sender edited a message, or deleted it for everyone. */
export interface ContentChange {
  chatId: string
  targetId: string
  kind: 'edit' | 'revoke'
  /** The new text of an edit (cut to the text limit); empty for a revoke. */
  text: string
  /** Who sent the protocol message: `me` or the person's id (the chat's id in a one-to-one chat). */
  sender: string
}

/** The text or caption of message content, as `normalizeMessage` reads it. */
function textOfContent(content: ReturnType<typeof extractMessageContent>): string {
  const type = content ? getContentType(content) : undefined
  if (!content || !type) return ''
  const body = content[type] as { text?: string | null; caption?: string | null } | string | null | undefined
  if (typeof body === 'string') return body
  return body && typeof body === 'object' ? (body.text ?? body.caption ?? '') : ''
}

/** What a protocol message edits or revokes, or `null` when the message is no edit or revoke. */
export function contentChangeOfMessage(message: WAMessage, resolve: (jid: string) => string = (jid) => jid): ContentChange | null {
  const rawChatId = message.key.remoteJid
  if (!isConversationJid(rawChatId)) return null
  const protocol = extractMessageContent(message.message ?? undefined)?.protocolMessage
  const targetId = protocol?.key?.id
  if (!protocol || !targetId) return null
  const chatId = canonicalJid(rawChatId, message.key.remoteJidAlt, resolve)
  const sender = message.key.fromMe === true ? 'me' : (message.key.participant ? canonicalJid(message.key.participant, message.key.participantAlt, resolve) : chatId)
  const type = protocol.type
  if (type === proto.Message.ProtocolMessage.Type.REVOKE) return { chatId, targetId, kind: 'revoke', text: '', sender }
  if (type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT) {
    const edited = protocol.editedMessage
    return { chatId, targetId, kind: 'edit', sender, text: textOfContent(extractMessageContent(edited ?? undefined)).slice(0, WHATSAPP_LIMITS.maxTextChars) }
  }
  return null
}

/** The id of a person or chat to store under: the number's id when the LID's number is known. */
function canonicalJid(jid: string, alt: string | null | undefined, resolve: (jid: string) => string): string {
  const id = jidNormalizedUser(jid)
  if (id.endsWith('@lid') && alt && jidNormalizedUser(alt).endsWith('@s.whatsapp.net')) return jidNormalizedUser(alt)
  return resolve(id)
}

/**
 * The record of a message, or `null` when it is not a message a person wrote (a protocol message such
 * as a key distribution or a deletion notice, a reaction, the status feed).
 */
export function normalizeMessage(message: WAMessage, resolve: (jid: string) => string = (jid) => jid): { chatId: string; message: WhatsAppMessage; claim?: { mime: string | undefined; size: number | null }; ref?: WhatsAppMediaRef; thumb?: Buffer; hdParentId?: string } | null {
  const rawChatId = message.key.remoteJid
  const id = message.key.id
  if (!isConversationJid(rawChatId) || !id) return null
  const chatId = canonicalJid(rawChatId, message.key.remoteJidAlt, resolve)

  const content = extractMessageContent(message.message ?? undefined)
  if (!content) return null
  const contentType = getContentType(content)
  if (!contentType) return null
  if (contentType === 'protocolMessage' || contentType === 'reactionMessage' || contentType === 'senderKeyDistributionMessage') return null

  const kind = KIND_BY_CONTENT[contentType] ?? 'other'
  const body = content[contentType] as { text?: string | null; caption?: string | null; fileName?: string | null; name?: string | null; displayName?: string | null; mimetype?: string | null; fileLength?: unknown; jpegThumbnail?: Uint8Array | null; viewOnce?: boolean | null } | string | null | undefined
  let text = ''
  if (typeof body === 'string') text = body
  else if (body && typeof body === 'object') text = body.text ?? body.caption ?? body.name ?? body.displayName ?? ''

  const fromMe = message.key.fromMe === true
  const sender = fromMe ? 'me' : (message.key.participant ? canonicalJid(message.key.participant, message.key.participantAlt, resolve) : chatId)
  const ts = timestampOf(message.messageTimestamp)
  if (ts <= 0) return null

  const record: WhatsAppMessage = { id, ts, fromMe, sender, kind, text }
  const origin: NonNullable<WhatsAppMessage['origin']> = {}
  if (jidNormalizedUser(rawChatId) !== chatId) origin.chat = jidNormalizedUser(rawChatId)
  if (message.key.participant && jidNormalizedUser(message.key.participant) !== sender) origin.sender = jidNormalizedUser(message.key.participant)
  if (origin.chat || origin.sender) record.origin = origin
  if (!fromMe && message.pushName) record.senderName = message.pushName
  if (body && typeof body === 'object' && body.fileName) record.fileName = body.fileName
  const result: { chatId: string; message: WhatsAppMessage; claim?: { mime: string | undefined; size: number | null }; ref?: WhatsAppMediaRef; thumb?: Buffer; hdParentId?: string } = { chatId, message: record }
  if (body && typeof body === 'object' && kind !== 'text' && kind !== 'other' && kind !== 'location' && kind !== 'contact') {
    const size = timestampOf(body.fileLength)
    result.claim = { mime: body.mimetype ?? undefined, size: size > 0 ? size : null }
    result.ref = { type: contentType, data: JSON.stringify(pickMediaFields(body), BufferJSON.replacer) }
  }
  const thumb = body && typeof body === 'object' ? body.jpegThumbnail : null
  // View-once media keep no preview picture: it would stay readable after the medium is meant to be gone.
  const viewOnce = body && typeof body === 'object' && body.viewOnce === true
  if ((kind === 'image' || kind === 'video') && !viewOnce && thumb && thumb.length <= WHATSAPP_LIMITS.maxThumbBytes && isJpeg(thumb)) result.thumb = Buffer.from(thumb)
  const hdParentId = hdParentOf(message)
  if (hdParentId) result.hdParentId = hdParentId
  return result
}

/** Names of the association enum (the WhatsApp typings do not declare it, the runtime has it). */
const ASSOCIATION_TYPES = (proto as unknown as { MessageAssociation?: { AssociationType?: Record<number, string> } }).MessageAssociation?.AssociationType ?? {}

/**
 * A photo or video sent in HD goes out twice: the normal message and, a moment later, an HD copy that points back at it
 * (`messageAssociation`, a `*_DUAL_UPLOAD` type such as `HD_IMAGE_DUAL_UPLOAD`). A motion (live) photo likewise brings its short
 * video as a child (`MOTION_PHOTO`). The phone shows one message. Returns the id of
 * the normal message when `message` is such a copy.
 */
export function hdParentOf(message: WAMessage): string | null {
  const association = (message.message?.messageContextInfo as { messageAssociation?: { associationType?: unknown; parentMessageKey?: { id?: string | null } | null } | null } | null | undefined)?.messageAssociation
  const raw = association?.associationType
  // A decoded message carries the enum as a number; a plain object (tests, JSON) as its name.
  const type = typeof raw === 'number' ? ASSOCIATION_TYPES[raw] : raw
  const isCopy = typeof type === 'string' && (type.endsWith('_DUAL_UPLOAD') || type === 'MOTION_PHOTO')
  if (!isCopy) return null
  return association?.parentMessageKey?.id ?? null
}

/** The fields of a media descriptor that fetching needs; thumbnails and sidecars are left out (the preview is kept apart, see `thumb`). */
const MEDIA_FIELDS = ['url', 'directPath', 'mediaKey', 'mediaKeyTimestamp', 'fileEncSha256', 'fileSha256', 'fileLength', 'mimetype', 'fileName'] as const

function pickMediaFields(body: object): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const source = body as Record<string, unknown>
  for (const field of MEDIA_FIELDS) {
    if (source[field] !== undefined && source[field] !== null) out[field] = source[field]
  }
  return out
}

/** A readable fallback name for a chat or sender without a known name: the number part of the id. */
export function nameFromJid(jid: string): string {
  const user = jid.split('@')[0] ?? jid
  return user.split(':')[0] ?? user
}
