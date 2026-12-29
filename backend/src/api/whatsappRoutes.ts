/**
 * WhatsApp routes (feature `whatsapp`, default off). User level: everything belongs to the signed-in
 * user and no `:vaultId` is in the path, so the vault authorization middleware does not apply; the
 * target vault is checked in the service.
 *
 *   GET/PUT /whatsapp/config            — target vault, folder, time zone
 *   GET     /whatsapp/status            — link state; carries the QR code text while pairing
 *   POST    /whatsapp/connect           — start the link (QR code when the phone is not linked)
 *   POST    /whatsapp/disconnect        — close the connection, keep the login keys
 *   POST    /whatsapp/logout            — unlink the phone, remove keys and stored chats
 *   GET     /whatsapp/chats             — the stored chats
 *   GET     /whatsapp/chats/:chatId/messages?limit&before — a page of messages, oldest first
 *   POST    /whatsapp/import            — write new messages into notes of the target vault
 */

import type { Context } from 'hono'
import { Hono } from 'hono'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import {
  WhatsAppChatNotFoundError,
  WhatsAppConfigError,
  WhatsAppVaultNotFoundError,
  chatIdParamSchema,
  importBodySchema,
  messagesQuerySchema,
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
    if (error instanceof WhatsAppVaultNotFoundError || error instanceof WhatsAppChatNotFoundError) return c.json(createApiError(error.code, error.message), 404)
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

  app.post('/whatsapp/logout', handle('log out of', async (c, userId) => c.json(await service.logout(userId), 200)))

  app.get('/whatsapp/chats', handle('list chats of', async (c, userId) => c.json(await service.listChats(userId), 200)))

  app.get('/whatsapp/chats/:chatId/messages', handle('read messages of', async (c, userId) => {
    const id = chatIdParamSchema.safeParse({ chatId: c.req.param('chatId') })
    if (!id.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Chat-ID'), 400)
    const query = messagesQuerySchema.safeParse(c.req.query())
    if (!query.success) return c.json(createApiError('VALIDATION_ERROR', query.error.issues[0]?.message ?? 'Ungültige Anfrage'), 400)
    return c.json(await service.getMessages(userId, id.data.chatId, query.data.limit, query.data.before), 200)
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
    return c.json(await service.importNow(userId, parsed.data.chatId), 200)
  }))

  return app
}
