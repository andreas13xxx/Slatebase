import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminErrorReportsPanel } from './AdminErrorReportsPanel'

const entry = (over: Record<string, unknown> = {}) => ({
  fp: 'aaaaaaaaaaaa',
  kind: 'error',
  message: 'Cannot read properties of undefined',
  count: 12,
  firstSeen: '2026-12-10T10:00:00.000Z',
  lastSeen: '2026-12-12T10:00:00.000Z',
  versions: ['1.9.0', '1.10.0'],
  sources: ['frontend'],
  pluginIds: ['dataview'],
  sample: { stack: 'at foo (index.js:1:2)' },
  resolved: null,
  ...over,
})

describe('AdminErrorReportsPanel', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    window.__slatebaseCsrfToken = 'csrf-1'
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete window.__slatebaseCsrfToken
  })

  const ok = (items: unknown[]) => new Response(JSON.stringify({ items }), { status: 200 })

  it('lists the fingerprints with count, versions, plugin and stack', async () => {
    fetchMock.mockResolvedValue(ok([entry()]))
    render(<AdminErrorReportsPanel />)
    expect(await screen.findByText(/Cannot read properties of undefined/)).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText(/1\.9\.0, 1\.10\.0/)).toBeTruthy()
    expect(screen.getByText(/dataview/)).toBeTruthy()
    expect(screen.getByText('at foo (index.js:1:2)')).toBeTruthy()
    const url = fetchMock.mock.calls[0]?.[0] as string
    expect(url).toContain('/api/v1/admin/error-reports/summary')
    expect(url).toContain('days=7')
    expect(url).toContain('includeResolved=false')
  })

  it('shows an empty message', async () => {
    fetchMock.mockResolvedValue(ok([]))
    render(<AdminErrorReportsPanel />)
    expect(await screen.findByText(/Keine Fehlerberichte|No error reports/)).toBeTruthy()
  })

  it('shows the failure reason when loading fails', async () => {
    fetchMock.mockResolvedValue(new Response('{}', { status: 403 }))
    render(<AdminErrorReportsPanel />)
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/403/)
  })

  it('marks an error fixed in the newest version, with the CSRF token, and reloads', async () => {
    fetchMock.mockResolvedValueOnce(ok([entry()]))
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    fetchMock.mockResolvedValueOnce(ok([entry({ resolved: '1.10.0' })]))
    render(<AdminErrorReportsPanel />)
    await userEvent.click(await screen.findByRole('button', { name: /Erledigt|Mark fixed/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit]
    expect(url).toBe('/api/v1/admin/error-reports/aaaaaaaaaaaa')
    expect(init.method).toBe('PATCH')
    expect((init.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1')
    expect(JSON.parse(init.body as string)).toEqual({ resolvedIn: '1.10.0' })
    expect(await screen.findByRole('button', { name: /Wieder öffnen|Reopen/ })).toBeTruthy()
  })

  it('reloads with the chosen period and the resolved switch', async () => {
    fetchMock.mockResolvedValue(ok([]))
    render(<AdminErrorReportsPanel />)
    await screen.findByText(/Keine Fehlerberichte|No error reports/)
    await userEvent.selectOptions(screen.getByLabelText(/Zeitraum|Period/), '30')
    await userEvent.click(screen.getByLabelText(/erledigte|resolved/i))
    await waitFor(() => {
      const last = fetchMock.mock.calls[fetchMock.mock.calls.length - 1]?.[0] as string
      expect(last).toContain('days=30')
      expect(last).toContain('includeResolved=true')
    })
  })
})
