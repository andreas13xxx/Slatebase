// Calendar Routes — a vault's connected calendar accounts (read-only).
//
//   GET    /vaults/:vaultId/calendar/accounts               connected accounts
//   DELETE /vaults/:vaultId/calendar/accounts/:accountId    disconnect an account
//   GET    /vaults/:vaultId/calendar/calendars              calendars of all accounts (+ per-account errors)
//   GET    /vaults/:vaultId/calendar/events                 events in a window (+ per-calendar errors)
//   GET    /calendar-oauth/providers                        which sign-in buttons to show
//   POST   /vaults/:vaultId/calendar-oauth/start            -> provider authorization URL
//   POST   /calendar-oauth/complete                         code + state from the callback page
//   GET    /admin/calendar-oauth/providers                  admin: client ids, redirect URI
//   PUT    /admin/calendar-oauth/providers/:provider        admin: set client id / secret
//
// A calendar is private: every vault route is owner-only (VAULT_ROUTE_LEVEL_EXCEPTIONS). `complete`
// is bound to the user who started the sign-in through the single-use `state`.

import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import {
  CalendarAccountLimitError,
  CalendarAccountNotFoundError,
  CalendarAuthExpiredError,
  CalendarOAuthError,
  CalendarRangeError,
  isCalendarProvider,
} from '../calendar/index.js'
import type { ICalendarOAuthProviderStore, ICalendarOAuthService, ICalendarService } from '../calendar/index.js'

function createApiError(code: string, message: string) {
  return { code, message, timestamp: new Date().toISOString() }
}

const vaultIdSchema = z.string().min(1).max(64)
const accountIdSchema = z.string().regex(/^[a-f0-9]{12}$/, 'Invalid account')

const eventsQuerySchema = z.object({
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
  /** Repeated `calendar=<accountId>:<calendarId>`. */
  calendar: z.array(
    z.string().max(600).transform((value, ctx) => {
      const index = value.indexOf(':')
      const accountId = value.slice(0, index)
      const calendarId = value.slice(index + 1)
      if (index < 0 || !accountIdSchema.safeParse(accountId).success || calendarId === '') {
        ctx.addIssue({ code: 'custom', message: 'Invalid calendar' })
        return z.NEVER
      }
      return { accountId, calendarId }
    }),
  ).max(40),
})

const startSchema = z.object({
  provider: z.enum(['google']),
  reauthAccountId: accountIdSchema.optional(),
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

export interface CalendarRouteDependencies {
  service: ICalendarService
  oauth: ICalendarOAuthService
  providers: ICalendarOAuthProviderStore
  vaultRegistry: IVaultRegistry
  logger: ILogger
}

export function createCalendarRoutes(deps: CalendarRouteDependencies): Hono {
  const { service, oauth, providers, vaultRegistry, logger } = deps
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

  /** Session plus a valid, existing vault id. Access level is enforced by the vault-authorization middleware. */
  function requireVault(c: Context): { session: SessionContext; vaultId: string } | Response {
    const session = requireSession(c)
    if (session instanceof Response) return session
    const parsed = vaultIdSchema.safeParse(c.req.param('vaultId'))
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', 'Invalid vault'), 400)
    if (!vaultRegistry.findById(parsed.data)) {
      return c.json(createApiError('VAULT_NOT_FOUND', `Vault not found: ${parsed.data}`), 404)
    }
    return { session, vaultId: parsed.data }
  }

  async function readJson(c: Context): Promise<unknown | Response> {
    try {
      return await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
  }

  function mapError(c: Context, error: unknown, what: string): Response {
    if (error instanceof CalendarOAuthError) {
      const status = error.code === 'CALENDAR_OAUTH_NOT_CONFIGURED' || error.code === 'CALENDAR_OAUTH_DUPLICATE' ? 409
        : error.code === 'CALENDAR_OAUTH_FAILED' ? 502
        : 400
      return c.json(createApiError(error.code, error.message), status)
    }
    if (error instanceof CalendarAuthExpiredError) return c.json(createApiError(error.code, error.message), 409)
    if (error instanceof CalendarAccountNotFoundError) return c.json(createApiError(error.code, error.message), 404)
    if (error instanceof CalendarAccountLimitError) return c.json(createApiError(error.code, error.message), 409)
    if (error instanceof CalendarRangeError) return c.json(createApiError(error.code, error.message), 400)
    logger.error(`${what} failed unexpectedly`, { message: error instanceof Error ? error.message : String(error) })
    return c.json(createApiError('INTERNAL_ERROR', `${what} failed`), 500)
  }

  app.get('/vaults/:vaultId/calendar/accounts', async (c) => {
    const ctx = requireVault(c)
    if (ctx instanceof Response) return ctx
    return c.json({ accounts: await service.listAccounts(ctx.vaultId) }, 200)
  })

  app.delete('/vaults/:vaultId/calendar/accounts/:accountId', async (c) => {
    const ctx = requireVault(c)
    if (ctx instanceof Response) return ctx
    const accountId = accountIdSchema.safeParse(c.req.param('accountId'))
    if (!accountId.success) return c.json(createApiError('VALIDATION_ERROR', 'Invalid account'), 400)
    try {
      await service.removeAccount(ctx.vaultId, accountId.data)
      return c.json({ ok: true }, 200)
    } catch (error) {
      return mapError(c, error, 'Calendar account removal')
    }
  })

  app.get('/vaults/:vaultId/calendar/calendars', async (c) => {
    const ctx = requireVault(c)
    if (ctx instanceof Response) return ctx
    try {
      return c.json(await service.listCalendars(ctx.vaultId), 200)
    } catch (error) {
      return mapError(c, error, 'Calendar list')
    }
  })

  app.get('/vaults/:vaultId/calendar/events', async (c) => {
    const ctx = requireVault(c)
    if (ctx instanceof Response) return ctx
    const parsed = eventsQuerySchema.safeParse({
      from: c.req.query('from'),
      to: c.req.query('to'),
      calendar: c.req.queries('calendar') ?? [],
    })
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query'), 400)
    try {
      return c.json(await service.listEvents(ctx.vaultId, { from: parsed.data.from, to: parsed.data.to, calendars: parsed.data.calendar }), 200)
    } catch (error) {
      return mapError(c, error, 'Calendar events')
    }
  })

  app.get('/calendar-oauth/providers', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    return c.json({ providers: await oauth.availableProviders() }, 200)
  })

  app.post('/vaults/:vaultId/calendar-oauth/start', async (c) => {
    const ctx = requireVault(c)
    if (ctx instanceof Response) return ctx
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = startSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    try {
      const authUrl = await oauth.start({ userId: ctx.session.userId, vaultId: ctx.vaultId, provider: parsed.data.provider, reauthAccountId: parsed.data.reauthAccountId })
      return c.json({ authUrl }, 200)
    } catch (error) {
      return mapError(c, error, 'Calendar sign-in start')
    }
  })

  app.post('/calendar-oauth/complete', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = completeSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    try {
      const account = await oauth.complete({ userId: session.userId, state: parsed.data.state, code: parsed.data.code })
      return c.json({ account }, 200)
    } catch (error) {
      return mapError(c, error, 'Calendar sign-in')
    }
  })

  app.get('/admin/calendar-oauth/providers', async (c) => {
    const session = requireAdmin(c)
    if (session instanceof Response) return session
    const [google, redirectUri] = await Promise.all([providers.view('google'), oauth.redirectUri()])
    return c.json({ providers: [google], redirectUri }, 200)
  })

  app.put('/admin/calendar-oauth/providers/:provider', async (c) => {
    const session = requireAdmin(c)
    if (session instanceof Response) return session
    const provider = c.req.param('provider')
    if (!isCalendarProvider(provider)) return c.json(createApiError('VALIDATION_ERROR', 'Unknown provider'), 400)
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = providerSettingsSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    await providers.set(provider, parsed.data.clientId, parsed.data.clientSecret)
    logger.info('Calendar OAuth provider settings changed', { provider, by: session.userId })
    return c.json(await providers.view(provider), 200)
  })

  return app
}
