/**
 * WhatsApp routes (feature `whatsapp`, default on). User level: everything belongs to the signed-in
 * user and no `:vaultId` is in the path, so the vault authorization middleware does not apply; the
 * target vault is checked in the service.
 *
 *   GET/PUT /whatsapp/config            — target vault, folder, time zone
 *   GET     /whatsapp/status            — link state; carries the QR code text while pairing
 *   POST    /whatsapp/connect           — start the link (QR code when the phone is not linked)
 *   POST    /whatsapp/disconnect        — close the connection, keep the login keys
 *   DELETE  /whatsapp/chats/:chatId/messages/:messageId?scope=me|everyone — delete a message
 *   POST    /whatsapp/reset             — logout, wipe, then a new link (new QR code); the settings stay
 *   GET     /whatsapp/chats/:chatId/presence — online / last seen (subscribes on the first call)
 *   GET     /whatsapp/chats/:chatId/contact  — name, number and about text for the contact modal
 *   POST    /whatsapp/logout            — unlink the phone, remove keys and stored chats
 *   GET     /whatsapp/chats             — the stored chats
 *   GET     /whatsapp/chats/:chatId/avatar — the chat's profile picture (JPEG), 204 when there is none
 *   GET     /whatsapp/chats/:chatId/messages?limit&before — a page of messages, oldest first
 *   GET     /whatsapp/chats/:chatId/messages/:messageId/media — the stored medium of a message
 *   POST    /whatsapp/chats/:chatId/messages/:messageId/media — fetch the medium of an older message now
 *   POST    /whatsapp/chats/:chatId/send-file — send a file (multipart: file, caption, replyTo) into a stored chat
 *   PUT     /whatsapp/chats/:chatId/messages/:messageId/reaction — react with one emoji (body `{ emoji }`; empty text takes it back)
 *   POST    /whatsapp/chats/:chatId/read — mark a chat read in Slatebase (WhatsApp is not told)
 *   POST    /whatsapp/chats/:chatId/send — send a text into a stored chat (needs an open connection)
 *   POST    /whatsapp/import            — write new messages into notes of the target vault (all, one chat, or chosen messages of one chat)
 */

import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import {
  WhatsAppChatNotFoundError,
  WhatsAppMessageNotFoundError,
  WHATSAPP_LIMITS,
  WhatsAppConfigError,
  WhatsAppMediaUnavailableError,
  WhatsAppNotConnectedError,
  WhatsAppRateLimitedError,
  WhatsAppVaultNotFoundError,
  chatIdParamSchema,
  importBodySchema,
  messageIdParamSchema,
  messagesQuerySchema,
  reactionBodySchema,
  deleteQuerySchema,
  sendBodySchema,
  updateWhatsAppConfigSchema,
} from '../whatsapp/index.js'
import type { WhatsAppConfig, WhatsAppService } from '../whatsapp/index.js'

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

export interface WhatsAppRoutesDeps {
  service: WhatsAppService
  logger: ILogger
}

export function createWhatsAppRoutes(deps: WhatsAppRoutesDeps): Hono {
  const { service, logger } = deps
  const app = new Hono()

  function userOf(c: Context): { userId: string } | { response: Response } {
    const session = c.get('session') as SessionContext | undefined
    if (!session) return { response: c.json(createApiError('UNAUTHORIZED', 'Authentication required'), 401) }
    return { userId: session.userId }
  }

  function handleError(c: Context, error: unknown, action: string, userId: string): Response {
    if (error instanceof WhatsAppVaultNotFoundError || error instanceof WhatsAppChatNotFoundError || error instanceof WhatsAppMessageNotFoundError) return c.json(createApiError(error.code, error.message), 404)
    if (error instanceof WhatsAppNotConnectedError) return c.json(createApiError(error.code, error.message), 409)
    if (error instanceof WhatsAppMediaUnavailableError) return c.json(createApiError(error.code, error.message), 502)
    if (error instanceof WhatsAppRateLimitedError) return c.json(createApiError(error.code, error.message), 429)
    if (error instanceof WhatsAppConfigError) return c.json(createApiError(error.code, error.message), 400)
    logger.error(`Failed to ${action} WhatsApp`, { userId, error: String(error) })
    return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
  }

  /** Runs a handler for the signed-in user and maps its errors. */
  function handle(action: string, run: (c: Context, userId: string) => Promise<Response>): (c: Context) => Promise<Response> {
    return async (c) => {
      const user = userOf(c)
      if ('response' in user) return user.response
      try {
        return await run(c, user.userId)
      } catch (error) {
        return handleError(c, error, action, user.userId)
      }
    }
  }

  app.get('/whatsapp/config', handle('read config of', async (c, userId) => c.json(await service.getConfig(userId), 200)))

  app.put('/whatsapp/config', handle('save config of', async (c, userId) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = updateWhatsAppConfigSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Einstellungen'), 400)
    // Keys the client left out stay out: `exactOptionalPropertyTypes` forbids `undefined` values here.
    const patch: Partial<WhatsAppConfig> = {}
    if (parsed.data.vaultId !== undefined) patch.vaultId = parsed.data.vaultId
    if (parsed.data.folder !== undefined) patch.folder = parsed.data.folder
    if (parsed.data.timezone !== undefined) patch.timezone = parsed.data.timezone
    if (parsed.data.autoImport !== undefined) patch.autoImport = parsed.data.autoImport
    return c.json(await service.setConfig(userId, patch), 200)
  }))

  app.get('/whatsapp/status', handle('read status of', async (c, userId) => {
    c.header('Cache-Control', 'no-store') // carries the pairing code
    return c.json(await service.getStatus(userId), 200)
  }))

  app.post('/whatsapp/connect', handle('connect', async (c, userId) => {
    c.header('Cache-Control', 'no-store')
    return c.json(await service.connect(userId), 200)
  }))

  app.post('/whatsapp/disconnect', handle('disconnect', async (c, userId) => c.json(await service.disconnect(userId), 200)))

  app.post('/whatsapp/reset', handle('reset', async (c, userId) => c.json(await service.reset(userId), 200)))

  app.post('/whatsapp/logout', handle('log out of', async (c, userId) => c.json(await service.logout(userId), 200)))

  app.get('/whatsapp/chats', handle('list chats of', async (c, userId) => c.json(await service.listChats(userId), 200)))

  app.get('/whatsapp/chats/:chatId/messages', handle('read messages of', async (c, userId) => {
    const id = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!id.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    const query = messagesQuerySchema.safeParse(c.req.query())
    if (!query.success) return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Ungültige Anfrage'), 400)
    return c.json(await service.getMessages(userId, id.data.chatId, query.data.limit, query.data.before), 200)
  }))

  app.get('/whatsapp/chats/:chatId/avatar', handle('read the picture of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    let picture: Buffer | null
    try {
      picture = await service.getAvatar(userId, chat.data.chatId)
    } catch (error) {
      // A sender that has no chat of its own (a group member) simply has no picture to show.
      if (!(error instanceof WhatsAppChatNotFoundError)) throw error
      picture = null
    }
    // 204, not 404: "no picture" is the normal answer for many chats and must not show up as a failed request.
    if (picture === null) return c.body(null, 204, { 'Cache-Control': 'private, no-store' })
    return c.body(new Uint8Array(picture), 200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(picture.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    })
  }))

  app.get('/whatsapp/chats/:chatId/presence', handle('read the presence of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    c.header('Cache-Control', 'no-store')
    try {
      return c.json({ presence: await service.getPresence(userId, chat.data.chatId) }, 200)
    } catch (error) {
      // Without a connection there is nothing to ask; the header just shows no presence.
      if (error instanceof WhatsAppNotConnectedError) return c.json({ presence: null }, 200)
      throw error
    }
  }))

  app.get('/whatsapp/chats/:chatId/contact', handle('read the contact of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    c.header('Cache-Control', 'no-store')
    return c.json(await service.getContact(userId, chat.data.chatId), 200)
  }))

  app.get('/whatsapp/chats/:chatId/messages/:messageId/media', handle('read media of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    const message = messageIdParamSchema.safeParse({ messageId: c.req.param('messageId') })
    if (!chat.success || !message.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Anfrage'), 400)
    const media = await service.getMedia(userId, chat.data.chatId, message.data.messageId)
    // The type comes from an allowlist the server applied when it stored the file, never from the sender.
    // Whatever cannot run script still gets a strict policy, and anything else is a download.
    return c.body(new Uint8Array(media.data), 200, {
      'Content-Type': media.mime,
      'Content-Length': String(media.data.length),
      'Content-Disposition': `${media.inline ? 'inline' : 'attachment'}; filename="${media.name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    })
  }))

  app.get('/whatsapp/chats/:chatId/messages/:messageId/thumb', handle('read the preview of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    const message = messageIdParamSchema.safeParse({ messageId: c.req.param('messageId') })
    if (!chat.success || !message.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Anfrage'), 400)
    const data = await service.getThumb(userId, chat.data.chatId, message.data.messageId)
    return c.body(new Uint8Array(data), 200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(data.length),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    })
  }))

  // Reload the previews of a chat's older messages: starts a run (answered at once) and reports its state.
  app.post('/whatsapp/chats/:chatId/previews/reload', handle('reload previews of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    return c.json(await service.reloadPreviews(userId, chat.data.chatId), 200)
  }))

  app.get('/whatsapp/chats/:chatId/previews/reload', handle('read the preview reload of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    return c.json(await service.previewReloadStatus(userId, chat.data.chatId), 200)
  }))

  app.post('/whatsapp/chats/:chatId/read', handle('mark read in', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    await service.markRead(userId, chat.data.chatId)
    return c.body(null, 204)
  }))

  app.post('/whatsapp/chats/:chatId/send', handle('send to', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = sendBodySchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültiger Text'), 400)
    await service.sendText(userId, chat.data.chatId, parsed.data.text, parsed.data.replyTo)
    return c.body(null, 204)
  }))

  // A file is up to the media limit; the rest of the form is small.
  app.post(
    '/whatsapp/chats/:chatId/send-file',
    bodyLimit({
      maxSize: WHATSAPP_LIMITS.maxMediaBytes + 64 * 1024,
      onError: (c) => c.json(createApiError('PAYLOAD_TOO_LARGE', 'Die Datei ist zu groß'), 413),
    }),
    handle('send a file to', async (c, userId) => {
      const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
      if (!chat.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
      let form: Record<string, unknown>
      try {
        form = await c.req.parseBody()
      } catch {
        return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges Formular'), 400)
      }
      const file = form['file']
      if (!(file instanceof File)) return c.json(createApiError('VALIDATION_ERROR', 'Es fehlt eine Datei'), 400)
      const caption = typeof form['caption'] === 'string' ? form['caption'] : ''
      const replyRaw = form['replyTo']
      const reply = typeof replyRaw === 'string' && replyRaw !== '' ? messageIdParamSchema.safeParse({ messageId: replyRaw }) : null
      if (reply && !reply.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Nachrichten-ID'), 400)
      await service.sendFile(userId, chat.data.chatId, { data: Buffer.from(await file.arrayBuffer()), name: file.name, mime: file.type }, caption, reply?.data.messageId)
      return c.body(null, 204)
    }),
  )

  app.put('/whatsapp/chats/:chatId/messages/:messageId/reaction', handle('react in', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    const message = messageIdParamSchema.safeParse({ messageId: c.req.param('messageId') })
    if (!chat.success || !message.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Anfrage'), 400)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = reactionBodySchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Reaktion'), 400)
    await service.sendReaction(userId, chat.data.chatId, message.data.messageId, parsed.data.emoji)
    return c.body(null, 204)
  }))

  app.delete('/whatsapp/chats/:chatId/messages/:messageId', handle('delete a message in', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    const message = messageIdParamSchema.safeParse({ messageId: c.req.param('messageId') })
    const query = deleteQuerySchema.safeParse({ scope: c.req.query('scope') })
    if (!chat.success || !message.success || !query.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Anfrage'), 400)
    await service.deleteMessage(userId, chat.data.chatId, message.data.messageId, query.data.scope)
    return c.body(null, 204)
  }))

  app.post('/whatsapp/chats/:chatId/messages/:messageId/media', handle('fetch media of', async (c, userId) => {
    const chat = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    const message = messageIdParamSchema.safeParse({ messageId: c.req.param('messageId') })
    if (!chat.success || !message.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Anfrage'), 400)
    const media = await service.loadMedia(userId, chat.data.chatId, message.data.messageId)
    return c.json({ mime: media.mime, size: media.size }, 200)
  }))

  app.post('/whatsapp/import', handle('import', async (c, userId) => {
    let body: unknown = {}
    const text = await c.req.text()
    if (text.trim() !== '') {
      try {
        body = JSON.parse(text)
      } catch {
        return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
      }
    }
    const parsed = importBodySchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Anfrage'), 400)
    return c.json(await service.importNow(userId, parsed.data.chatId, parsed.data.messageIds), 200)
  }))

  return app
}
