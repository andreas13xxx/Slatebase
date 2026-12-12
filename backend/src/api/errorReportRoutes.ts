/**
 * Error report intake.
 *
 * Routes:
 *   POST  /error-reports                 — a batch of scrubbed, de-duplicated browser errors and warnings
 *   GET   /admin/error-reports/summary   — admin: open fingerprints of the last days, most frequent first
 *   GET   /admin/error-reports/:fp       — admin: the newest stored lines of one fingerprint
 *   PATCH /admin/error-reports/:fp       — admin: mark fixed in a version, or reopen
 *
 * Needs a session and CSRF token like every other write route (the shared middleware), is gated
 * on the `error-reporting` feature in the composition root, validated with Zod before anything is
 * stored, limited per user, and answers 204 without echoing anything back.
 */

import { Hono } from 'hono'
import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { SessionContext } from '../auth/index.js'
import type { IErrorReportService } from '../error-report/index.js'
import type { ILogger } from '../logger/index.js'
import { SlidingWindowRateLimiter } from '../shared/sliding-window-rate-limiter.js'

/** Largest accepted request body. */
export const MAX_BODY_BYTES = 64 * 1024
/** Batches per user and minute. */
export const BATCHES_PER_MINUTE = 30

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

const reportSchema = z.object({
  fp: z.string().regex(/^[0-9a-f]{12}$/),
  kind: z.enum(['error', 'warn', 'rejection', 'boundary']),
  message: z.string().max(2048),
  stack: z.string().max(8192).optional(),
  page: z.string().max(512).optional(),
  pluginId: z.string().max(128).optional(),
  count: z.number().int().min(1).max(1_000_000),
})

const batchSchema = z.object({
  session: z.string().min(1).max(64),
  version: z.string().max(64),
  browser: z.string().max(64),
  droppedByLimit: z.number().int().min(0).max(1_000_000),
  reports: z.array(reportSchema).max(50),
})

const FINGERPRINT = /^[0-9a-f]{12}$/

const summaryQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
  sinceVersion: z.string().max(64).optional(),
  includeResolved: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
})

const samplesQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(14),
  limit: z.coerce.number().int().min(1).max(20).default(5),
})

const resolveSchema = z.object({
  /** Version the error is fixed in, or `null` to reopen it. */
  resolvedIn: z.string().min(1).max(64).nullable(),
})

interface ErrorReportRoutesDeps {
  service: IErrorReportService
  logger: ILogger
}

/** Creates the Hono sub-app for error report intake. */
export function createErrorReportRoutes(deps: ErrorReportRoutesDeps): Hono {
  const { service, logger } = deps
  const app = new Hono()
  const limiter = new SlidingWindowRateLimiter(BATCHES_PER_MINUTE, 60_000)

  app.post(
    '/error-reports',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json(createApiError('PAYLOAD_TOO_LARGE', 'Request body too large'), 413),
    }),
    async (c: Context) => {
      const session = c.get('session') as SessionContext

      const limit = limiter.checkLimit(session.userId)
      if (!limit.allowed) {
        c.header('Retry-After', String(limit.retryAfter))
        return c.json(createApiError('RATE_LIMITED', 'Too many error reports'), 429)
      }
      limiter.recordRequest(session.userId)

      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        return c.json(createApiError('VALIDATION_ERROR', 'Request body is not valid JSON'), 400)
      }
      const parsed = batchSchema.safeParse(body)
      if (!parsed.success) {
        return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid error report'), 400)
      }

      const { reports, ...context } = parsed.data
      try {
        await service.recordBatch(reports, { ...context, userId: session.userId })
      } catch (error) {
        logger.error('Storing error reports failed', { error: String(error) })
        return c.json(createApiError('INTERNAL_ERROR', 'Could not store error reports'), 500)
      }
      return c.body(null, 204)
    },
  )

  // ── Admin reading (not feature-gated: stored reports stay readable after switching off) ──

  const isAdmin = (c: Context): boolean => (c.get('session') as SessionContext).role === 'admin'
  const forbidden = (c: Context): Response => c.json(createApiError('FORBIDDEN', 'Admin role required'), 403)

  app.get('/admin/error-reports/summary', async (c: Context) => {
    if (!isAdmin(c)) return forbidden(c)
    const parsed = summaryQuerySchema.safeParse({
      days: c.req.query('days'),
      sinceVersion: c.req.query('sinceVersion'),
      includeResolved: c.req.query('includeResolved'),
      limit: c.req.query('limit'),
    })
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const items = await service.summarize({
      days: parsed.data.days,
      sinceVersion: parsed.data.sinceVersion,
      includeResolved: parsed.data.includeResolved,
      limit: parsed.data.limit,
    })
    return c.json({ items }, 200)
  })

  app.get('/admin/error-reports/:fp', async (c: Context) => {
    if (!isAdmin(c)) return forbidden(c)
    const fp = c.req.param('fp') ?? ''
    if (!FINGERPRINT.test(fp)) return c.json(createApiError('VALIDATION_ERROR', 'Invalid fingerprint'), 400)
    const parsed = samplesQuerySchema.safeParse({ days: c.req.query('days'), limit: c.req.query('limit') })
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid query'), 400)
    }
    const items = await service.samples(fp, parsed.data.days, parsed.data.limit)
    return c.json({ items }, 200)
  })

  app.patch('/admin/error-reports/:fp', async (c: Context) => {
    if (!isAdmin(c)) return forbidden(c)
    const fp = c.req.param('fp') ?? ''
    if (!FINGERPRINT.test(fp)) return c.json(createApiError('VALIDATION_ERROR', 'Invalid fingerprint'), 400)
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Request body is not valid JSON'), 400)
    }
    const parsed = resolveSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid body'), 400)
    }
    await service.setResolved(fp, parsed.data.resolvedIn)
    return c.body(null, 204)
  })

  return app
}
