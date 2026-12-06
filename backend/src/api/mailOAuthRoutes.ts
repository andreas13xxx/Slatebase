// Mail OAuth Routes — sign mail accounts in with Google / Microsoft.
//
//   GET  /mail-oauth/providers                        which sign-in buttons to show
//   POST /vaults/:vaultId/mail-oauth/start            -> provider authorization URL
//   POST /mail-oauth/complete                         code + state from the callback page
//   GET  /admin/mail-oauth/providers                  admin: client ids, redirect URI
//   PUT  /admin/mail-oauth/providers/:provider        admin: set client id / secret
//
// Vault access for `start` is enforced by the vault-authorization middleware (POST = write).
// `complete` is bound to the user who started the sign-in via the single-use `state`.

import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { MailAuthExpiredError, MailOAuthError, mailImportConfigIdParamSchema } from '../mail-import/index.js'
import type { IMailOAuthService } from '../mail-import/oauth/mail-oauth-service.js'
import type { IMailOAuthProviderStore } from '../mail-import/oauth/provider-settings-store.js'
import { isMailOAuthProvider } from '../mail-import/oauth/providers.js'

function createApiError(code: string, message: string) {
  return { code, message, timestamp: new Date().toISOString() }
}

const startSchema = z.object({
  provider: z.enum(['google', 'microsoft']),
  reauthConfigId: z.string().min(1).max(64).optional(),
})

const completeSchema = z.object({
  state: z.string().min(16).max(256),
  code: z.string().min(1).max(4096),
})

const providerSettingsSchema = z.object({
  clientId: z.string().trim().max(512),
  /** undefined keeps the stored secret. */
  clientSecret: z.string().max(2048).optional(),
})

export interface MailOAuthRouteDependencies {
  service: IMailOAuthService
  providers: IMailOAuthProviderStore
  vaultRegistry: IVaultRegistry
  logger: ILogger
}

export function createMailOAuthRoutes(deps: MailOAuthRouteDependencies): Hono {
  const { service, providers, vaultRegistry, logger } = deps
  const app = new Hono()

  function requireSession(c: Context): SessionContext | Response {
    const session = c.get('session') as SessionContext | undefined
    return session ?? c.json(createApiError('UNAUTHORIZED', 'Not authenticated'), 401)
  }

  function requireAdmin(c: Context): SessionContext | Response {
    const session = requireSession(c)
    if (session instanceof Response) return session
    return session.role === 'admin' ? session : c.json(createApiError('FORBIDDEN', 'Admin role required'), 403)
  }

  function mapError(c: Context, error: unknown, what: string): Response {
    if (error instanceof MailOAuthError) {
      const status = error.code === 'MAIL_OAUTH_NOT_CONFIGURED' ? 409
        : error.code === 'MAIL_OAUTH_DUPLICATE' ? 409
        : error.code === 'MAIL_OAUTH_FAILED' ? 502
        : 400
      return c.json(createApiError(error.code, error.message), status)
    }
    if (error instanceof MailAuthExpiredError) {
      return c.json(createApiError(error.code, error.message), 409)
    }
    logger.error(`${what} failed unexpectedly`, { message: error instanceof Error ? error.message : String(error) })
    return c.json(createApiError('INTERNAL_ERROR', `${what} failed`), 500)
  }

  app.get('/mail-oauth/providers', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    return c.json({ providers: await service.availableProviders() }, 200)
  })

  app.post('/vaults/:vaultId/mail-oauth/start', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    const vaultId = c.req.param('vaultId')
    if (!vaultRegistry.findById(vaultId)) {
      return c.json(createApiError('VAULT_NOT_FOUND', `Vault not found: ${vaultId}`), 404)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = startSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    if (parsed.data.reauthConfigId !== undefined && !mailImportConfigIdParamSchema.safeParse({ vaultId, configId: parsed.data.reauthConfigId }).success) {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid account'), 400)
    }
    try {
      const authUrl = await service.start({ userId: session.userId, vaultId, provider: parsed.data.provider, reauthConfigId: parsed.data.reauthConfigId })
      return c.json({ authUrl }, 200)
    } catch (error) {
      return mapError(c, error, 'Mail sign-in start')
    }
  })

  app.post('/mail-oauth/complete', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = completeSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    try {
      const config = await service.complete({ userId: session.userId, state: parsed.data.state, code: parsed.data.code })
      return c.json({ config }, 200)
    } catch (error) {
      return mapError(c, error, 'Mail sign-in')
    }
  })

  app.get('/admin/mail-oauth/providers', async (c) => {
    const session = requireAdmin(c)
    if (session instanceof Response) return session
    const [google, microsoft, redirectUri] = await Promise.all([providers.view('google'), providers.view('microsoft'), service.redirectUri()])
    return c.json({ providers: [google, microsoft], redirectUri }, 200)
  })

  app.put('/admin/mail-oauth/providers/:provider', async (c) => {
    const session = requireAdmin(c)
    if (session instanceof Response) return session
    const provider = c.req.param('provider')
    if (!isMailOAuthProvider(provider)) {
      return c.json(createApiError('VALIDATION_ERROR', 'Unknown provider'), 400)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = providerSettingsSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    await providers.set(provider, parsed.data.clientId, parsed.data.clientSecret)
    logger.info('Mail OAuth provider settings changed', { provider, by: session.userId })
    return c.json(await providers.view(provider), 200)
  })

  return app
}
