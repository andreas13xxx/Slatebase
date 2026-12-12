import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from './index'
import type { ErrorReportBatch } from '../error-reporting/types'

const batch: ErrorReportBatch = { session: 's', version: '1.0.0', browser: 'Firefox 140', reports: [], droppedByLimit: 0 }

describe('ApiClient.postErrorReports', () => {
  let client: ApiClient
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    client = new ApiClient()
    client.setCsrfToken('csrf-1')
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('posts the batch with the CSRF token and the keepalive flag', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }))
    expect(await client.postErrorReports(batch, true)).toBe(204)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/error-reports')
    expect(init.method).toBe('POST')
    expect(init.keepalive).toBe(true)
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1')
    expect(JSON.parse(init.body as string)).toEqual(batch)
  })

  it('reports 403 only when the feature is off, not for a stale CSRF token', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'FEATURE_DISABLED' }), { status: 403 }))
    expect(await client.postErrorReports(batch, false)).toBe(403)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ code: 'CSRF_INVALID' }), { status: 403 }))
    expect(await client.postErrorReports(batch, false)).toBe(0)
  })

  it('never touches the session: a 401 does not log the user out', async () => {
    const onExpired = vi.fn()
    client.setOnSessionExpired(onExpired)
    fetchMock.mockResolvedValue(new Response(null, { status: 401 }))
    expect(await client.postErrorReports(batch, false)).toBe(401)
    expect(onExpired).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
