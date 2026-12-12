import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { BATCHES_PER_MINUTE, MAX_BODY_BYTES, createErrorReportRoutes } from './errorReportRoutes.js'
import { createFeatureGuard } from '../feature-toggle/index.js'
import type { BatchContext, IErrorReportService, IncomingReport } from '../error-report/index.js'
import type { ILogger } from '../logger/index.js'

function createMockLogger(): ILogger {
  const noop = (): void => {}
  return { debug: noop, info: noop, warn: noop, error: noop } as unknown as ILogger
}

const validReport = { fp: 'aaaaaaaaaaaa', kind: 'error', message: 'boom', count: 1 }
const validBatch = { session: 's1', version: '1.0.0', browser: 'Firefox 140', droppedByLimit: 0, reports: [validReport] }

describe('Error report route', () => {
  let recorded: Array<{ reports: readonly IncomingReport[]; ctx: BatchContext }>
  let service: IErrorReportService
  let app: Hono
  let enabled: boolean

  beforeEach(() => {
    recorded = []
    enabled = true
    service = {
      recordBatch: vi.fn(async (reports, ctx) => { recorded.push({ reports, ctx }) }),
      recordBackend: vi.fn(),
      summarize: vi.fn(),
      samples: vi.fn(),
      setResolved: vi.fn(),
      purge: vi.fn(),
    } as unknown as IErrorReportService
    app = new Hono()
    app.use('/api/v1/*', async (c, next) => {
      c.set('session' as never, { userId: c.req.header('x-test-user') ?? 'u1', username: 'a', role: 'user' } as never)
      await next()
    })
    app.use('/api/v1/error-reports', createFeatureGuard('error-reporting', { isEnabled: () => enabled } as never))
    app.route('/api/v1', createErrorReportRoutes({ service, logger: createMockLogger() }))
  })

  const post = (body: unknown, headers: Record<string, string> = {}): Promise<Response> =>
    Promise.resolve(
      app.request('/api/v1/error-reports', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    )

  it('stores a valid batch with the user from the session and answers 204', async () => {
    const res = await post(validBatch)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]?.ctx).toMatchObject({ userId: 'u1', session: 's1', version: '1.0.0' })
    expect(recorded[0]?.reports).toHaveLength(1)
  })

  it('answers 403 when the feature is off and stores nothing', async () => {
    enabled = false
    const res = await post(validBatch)
    expect(res.status).toBe(403)
    expect(recorded).toHaveLength(0)
  })

  it.each([
    ['not JSON', '{nope'],
    ['no reports array', { ...validBatch, reports: undefined }],
    ['more than 50 reports', { ...validBatch, reports: Array.from({ length: 51 }, () => validReport) }],
    ['bad fingerprint', { ...validBatch, reports: [{ ...validReport, fp: 'XYZ' }] }],
    ['unknown kind', { ...validBatch, reports: [{ ...validReport, kind: 'log' }] }],
    ['count zero', { ...validBatch, reports: [{ ...validReport, count: 0 }] }],
    ['overlong message', { ...validBatch, reports: [{ ...validReport, message: 'x'.repeat(2049) }] }],
    ['missing session', { ...validBatch, session: '' }],
  ])('rejects %s with 400', async (_name, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    const json = (await res.json()) as { code: string; message: string; timestamp: string }
    expect(json.code).toBe('VALIDATION_ERROR')
    expect(typeof json.timestamp).toBe('string')
    expect(recorded).toHaveLength(0)
  })

  it('rejects a body over the limit with 413', async () => {
    const big = { ...validBatch, browser: 'x'.repeat(MAX_BODY_BYTES) }
    const res = await post(big)
    expect(res.status).toBe(413)
  })

  it('limits batches per user and answers 429', async () => {
    for (let i = 0; i < BATCHES_PER_MINUTE; i++) {
      expect((await post(validBatch)).status).toBe(204)
    }
    const res = await post(validBatch)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).not.toBeNull()
    // another user is not affected
    expect((await post(validBatch, { 'x-test-user': 'u2' })).status).toBe(204)
  })

  it('does not leak details when storing fails', async () => {
    ;(service.recordBatch as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('disk full at /secret/path'))
    const res = await post(validBatch)
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('/secret/path')
  })
})
