/**
 * Delivery state of the user's own messages (the ticks): what is stored, how a change is applied (only ever
 * upwards) and how it is read from what Baileys delivers. A change is a small patch line in the chat file, like
 * reactions and previews are.
 */

import { proto } from '@whiskeysockets/baileys'
import type { WAMessage } from '@whiskeysockets/baileys'
import type { WhatsAppMessage, WhatsAppMessageStatus } from './types.js'

/** Order of the states; an error is outside it (see {@link applyStatus}). */
const RANK: Record<Exclude<WhatsAppMessageStatus, 'error'>, number> = { pending: 0, sent: 1, delivered: 2, read: 3, played: 4 }

/** Longest error reason kept, in characters. */
export const MAX_STATUS_ERROR_CHARS = 120

/** What a patch line carries: the state, and the reason for an error. */
export interface StatusChange {
  s: WhatsAppMessageStatus
  /** Reason of an `error`. */
  e?: string | undefined
}

/** The status fields of a stored message. */
export type StatusFields = Pick<WhatsAppMessage, 'status' | 'statusError'>

const STATES = new Set<string>(['pending', 'sent', 'delivered', 'read', 'played', 'error'])

/** A patch line `{ p, st }` for a message, or `null`. */
export function parseStatusPatch(value: unknown): { p: string; st: StatusChange } | null {
  if (!value || typeof value !== 'object') return null
  const { p, st } = value as { p?: unknown; st?: unknown }
  if (typeof p !== 'string' || !st || typeof st !== 'object') return null
  const c = st as Record<string, unknown>
  if (typeof c['s'] !== 'string' || !STATES.has(c['s'])) return null
  const change: StatusChange = { s: c['s'] as WhatsAppMessageStatus }
  if (typeof c['e'] === 'string') change.e = c['e'].slice(0, MAX_STATUS_ERROR_CHARS)
  return { p, st: change }
}

/**
 * The status fields after a change, or `null` when it changes nothing. A state only moves up (never from read
 * back to delivered). An error replaces a message that was not delivered yet; a later better state replaces
 * the error (the message went out after all); `pending` is not better than an error. A delivered or read message ignores an error.
 */
export function applyStatus(current: StatusFields, change: StatusChange): StatusFields | null {
  const from = current.status
  if (change.s === 'error') {
    if (from !== undefined && from !== 'pending' && from !== 'sent' && from !== 'error') return null
    if (from === 'error' && current.statusError === change.e) return null
    const next: StatusFields = { status: 'error' }
    if (change.e) next.statusError = change.e
    return next
  }
  // After an error a late `pending` (WhatsApp's retry) does not bring the clock back: only a real step up does.
  const base = from === undefined ? -1 : from === 'error' ? RANK.pending : RANK[from]
  return RANK[change.s] > base ? { status: change.s } : null
}

/** The state of two copies of one message: the further one. Used when two chat files merge. */
export function mergeStatus(a: StatusFields, b: StatusFields): StatusFields {
  const asChange = (f: StatusFields): StatusChange | null => (f.status ? { s: f.status, e: f.statusError } : null)
  const change = asChange(b)
  if (!change) return a
  return applyStatus(a, change) ?? a
}

/** Puts a status onto a message record. */
export function setStatusFields(message: WhatsAppMessage, fields: StatusFields): void {
  message.status = fields.status
  if (fields.statusError) message.statusError = fields.statusError
  else delete message.statusError
}

/** The state of a Baileys status number. `ERROR` is only trusted from a live event, see callers. */
export function statusOfBaileys(status: number | null | undefined): WhatsAppMessageStatus | undefined {
  switch (status) {
    case proto.WebMessageInfo.Status.ERROR: return 'error'
    case proto.WebMessageInfo.Status.PENDING: return 'pending'
    case proto.WebMessageInfo.Status.SERVER_ACK: return 'sent'
    case proto.WebMessageInfo.Status.DELIVERY_ACK: return 'delivered'
    case proto.WebMessageInfo.Status.READ: return 'read'
    case proto.WebMessageInfo.Status.PLAYED: return 'played'
    default: return undefined
  }
}

/**
 * The state a stored or delivered message carries. Only own messages have one. A decoded message that has no
 * status field reads as `0` (ERROR) by protobuf default: only an own property counts. History never claims an
 * error (it could not tell why, and old messages would all turn red).
 */
export function statusOfMessage(raw: WAMessage, live: boolean): StatusChange | undefined {
  if (raw.key.fromMe !== true || !Object.prototype.hasOwnProperty.call(raw, 'status')) return undefined
  const s = statusOfBaileys(raw.status)
  if (!s || (s === 'error' && !live)) return undefined
  const change: StatusChange = { s }
  if (s === 'error') change.e = errorReason(raw.messageStubParameters?.[0])
  return change
}

/** A short, printable reason; a generic code word when WhatsApp gave none. */
export function errorReason(detail: unknown): string {
  const text = typeof detail === 'string' ? detail.replace(/[^\P{C}\n]/gu, ' ').replace(/\s+/g, ' ').trim() : ''
  return text ? text.slice(0, MAX_STATUS_ERROR_CHARS) : 'not_delivered'
}

/** Which receipt field of a per-recipient receipt says what. `played` wins over `read` over `delivered`. */
export function stateOfReceipt(receipt: { receiptTimestamp?: unknown; readTimestamp?: unknown; playedTimestamp?: unknown }): 'delivered' | 'read' | 'played' | null {
  if (receipt.playedTimestamp) return 'played'
  if (receipt.readTimestamp) return 'read'
  if (receipt.receiptTimestamp) return 'delivered'
  return null
}
