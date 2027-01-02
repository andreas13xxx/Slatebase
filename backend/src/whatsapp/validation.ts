import { z } from 'zod'
import { MAX_REACTION_CHARS, isValidReactionEmoji } from './reactions.js'

const MAX_FOLDER_LENGTH = 200

/** Partial settings update. Unknown keys are refused. */
export const updateWhatsAppConfigSchema = z.strictObject({
  vaultId: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Vault-ID').nullable().optional(),
  folder: z.string().max(MAX_FOLDER_LENGTH + 20).optional(),
  timezone: z.string().min(1).max(64).optional(),
  autoImport: z.boolean().optional(),
})

/** A chat id: `<digits or group id>@<server>`; only the characters WhatsApp ids use. */
export const chatIdParamSchema = z.object({
  chatId: z.string().min(3).max(120).regex(/^[0-9A-Za-z._:-]+@[a-z.]+$/, 'Ungültige Chat-ID'),
})

/** A message id: what WhatsApp uses (letters, digits, `_`, `-`). */
export const messageIdParamSchema = z.object({
  messageId: z.string().min(1).max(80).regex(/^[0-9A-Za-z_-]+$/, 'Ungültige Nachrichten-ID'),
})

/** Body of a send: the text only. */
export const sendBodySchema = z.strictObject({
  text: z.string().min(1).max(4096),
  replyTo: z.string().min(1).max(80).regex(/^[0-9A-Za-z_-]+$/).optional(),
})

/** Body of a reaction: one emoji, or the empty text to take the reaction back. */
export const reactionBodySchema = z.strictObject({
  emoji: z.string().max(MAX_REACTION_CHARS).refine((text) => text === '' || isValidReactionEmoji(text), { message: 'Keine gültige Reaktion' }),
})

/** Where a message is deleted: `me` in Slatebase only, `everyone` on WhatsApp too (own messages). */
export const deleteQuerySchema = z.strictObject({ scope: z.enum(['me', 'everyone']) })

/** Paging of a chat's messages: `before` is the epoch-seconds timestamp to page back from. */
export const messagesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().positive().optional(),
})

/** Body of an import: all chats, one chat, or chosen messages of one chat. */
export const importBodySchema = z.strictObject({
  chatId: z.string().min(3).max(120).regex(/^[0-9A-Za-z._:-]+@[a-z.]+$/, 'Ungültige Chat-ID').optional(),
  messageIds: z.array(z.string().min(1).max(80).regex(/^[0-9A-Za-z_-]+$/, 'Ungültige Nachrichten-ID')).min(1).max(200).optional(),
}).refine((body) => body.messageIds === undefined || body.chatId !== undefined, { message: 'Einzelne Nachrichten brauchen einen Chat', path: ['messageIds'] })
