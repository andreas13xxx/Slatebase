// Calendar Routes — the signed-in user's connected calendar accounts (read-only).
//
//   GET    /calendar/accounts               connected accounts
//   DELETE /calendar/accounts/:accountId    disconnect an account
//   GET    /calendar/calendars              calendars of all accounts (+ per-account errors)
//   GET    /calendar/events                 events in a window (+ per-calendar errors)
//   GET    /calendar-oauth/providers            the user's OAuth app: client id, secret set?, redirect URI
//   PUT    /calendar-oauth/providers/:provider  set the user's client id / secret
//   POST   /calendar-oauth/start                -> provider authorization URL
//   POST   /calendar-oauth/complete             code + state from the callback page
//
// A calendar is private to its user: accounts, sign-ins and the OAuth app (each user registers an
// app of their own) are keyed by the session user, so nobody else can see or change them. These
// routes are not vault-scoped. `complete` is bound to the user who started the sign-in through
// the single-use `state`.

import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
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
  logger: ILogger
}

export function createCalendarRoutes(deps: CalendarRouteDependencies): Hono {
  const { service, oauth, providers, logger } = deps
  const app = new Hono()

  function requireSession(c: Context): SessionContext | Response {
    const session = c.get('session') as SessionContext | undefined
    return session ?? c.json(createApiError('UNAUTHORIZED', 'Not authenticated'), 401)
  }

  /** The signed-in user, or the ready 401. Everything here is scoped to this user. */
  function requireUser(c: Context): { session: SessionContext; ownerId: string } | Response {
    const session = requireSession(c)
    if (session instanceof Response) return session
    return { session, ownerId: session.userId }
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

  /** The user's OAuth apps (never the secret) plus the redirect URI to register, or null without a public address. */
  async function describeProviders(ownerId: string) {
    const [google, redirectUri, available] = await Promise.all([providers.view(ownerId, 'google'), oauth.redirectUri(), oauth.availableProviders(ownerId)])
    return {
      providers: [{ ...google, configured: available.find((p) => p.provider === 'google')?.configured ?? false }],
      redirectUri,
    }
  }

  app.get('/calendar/accounts', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    return c.json({ accounts: await service.listAccounts(ctx.ownerId) }, 200)
  })

  app.delete('/calendar/accounts/:accountId', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    const accountId = accountIdSchema.safeParse(c.req.param('accountId'))
    if (!accountId.success) return c.json(createApiError('VALIDATION_ERROR', 'Invalid account'), 400)
    try {
      await service.removeAccount(ctx.ownerId, accountId.data)
      return c.json({ ok: true }, 200)
    } catch (error) {
      return mapError(c, error, 'Calendar account removal')
    }
  })

  app.get('/calendar/calendars', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    try {
      return c.json(await service.listCalendars(ctx.ownerId), 200)
    } catch (error) {
      return mapError(c, error, 'Calendar list')
    }
  })

  app.get('/calendar/events', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    const parsed = eventsQuerySchema.safeParse({
      from: c.req.query('from'),
      to: c.req.query('to'),
      calendar: c.req.queries('calendar') ?? [],
    })
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query'), 400)
    try {
      return c.json(await service.listEvents(ctx.ownerId, { from: parsed.data.from, to: parsed.data.to, calendars: parsed.data.calendar }), 200)
    } catch (error) {
      return mapError(c, error, 'Calendar events')
    }
  })

  app.get('/calendar-oauth/providers', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    return c.json(await describeProviders(ctx.ownerId), 200)
  })

  app.put('/calendar-oauth/providers/:provider', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    const provider = c.req.param('provider')
    if (!isCalendarProvider(provider)) return c.json(createApiError('VALIDATION_ERROR', 'Unknown provider'), 400)
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = providerSettingsSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    await providers.set(ctx.ownerId, provider, parsed.data.clientId, parsed.data.clientSecret)
    logger.info('Calendar OAuth app changed', { ownerId: ctx.ownerId, provider })
    return c.json(await describeProviders(ctx.ownerId), 200)
  })

  app.post('/calendar-oauth/start', async (c) => {
    const ctx = requireUser(c)
    if (ctx instanceof Response) return ctx
    const body = await readJson(c)
    if (body instanceof Response) return body
    const parsed = startSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    try {
      const authUrl = await oauth.start({ userId: ctx.session.userId, provider: parsed.data.provider, reauthAccountId: parsed.data.reauthAccountId })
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

  return app
}
