import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { routeFetch } from '../account/test-helpers'
import { ConnectedApps } from './ConnectedApps'

const grant = {
  grantId: 'g1',
  clientName: 'Claude',
  redirectHost: 'claude.ai',
  scope: ['mcp:read'],
  createdAt: '2026-11-01T10:00:00.000Z',
  lastUsedAt: null,
}

afterEach(() => vi.unstubAllGlobals())

describe('ConnectedApps', () => {
  it('renders nothing while OAuth is unavailable and nothing is connected', async () => {
    const { fn } = routeFetch({ 'GET /api/v1/oauth/grants': () => ({ body: { grants: [], available: false } }) })
    const { container } = render(<ConnectedApps getCsrfToken={() => 'c'} />)
    await waitFor(() => expect(fn).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the section with an empty hint while OAuth is available', async () => {
    routeFetch({ 'GET /api/v1/oauth/grants': () => ({ body: { grants: [], available: true } }) })
    render(<ConnectedApps getCsrfToken={() => 'c'} />)
    expect(await screen.findByText('Keine Apps verbunden.')).toBeInTheDocument()
  })

  it('still lists grants after OAuth was switched off, so they can be seen and removed', async () => {
    routeFetch({ 'GET /api/v1/oauth/grants': () => ({ body: { grants: [grant], available: false } }) })
    render(<ConnectedApps getCsrfToken={() => 'c'} />)
    const item = (await screen.findByText('Claude')).closest('li')!
    expect(within(item).getByText(/claude\.ai · Nur lesen/)).toBeInTheDocument()
    expect(within(item).getByText(/noch nie benutzt/)).toBeInTheDocument()
  })

  it('disconnects after confirmation and reloads the list', async () => {
    let grants = [grant]
    const { calls } = routeFetch({
      'GET /api/v1/oauth/grants': () => ({ body: { grants, available: true } }),
      'DELETE /api/v1/oauth/grants/g1': () => { grants = []; return { status: 204 } },
    })
    const user = userEvent.setup()
    render(<ConnectedApps getCsrfToken={() => 'csrf-9'} />)

    await user.click(await screen.findByRole('button', { name: 'Trennen' }))
    expect(screen.getByText(/„Claude" verliert sofort den Zugriff/)).toBeInTheDocument()
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Trennen' }))

    expect(await screen.findByText('Keine Apps verbunden.')).toBeInTheDocument()
    const del = calls.find((c) => c.key.startsWith('DELETE'))!
    expect((del.init!.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-9')
  })

  it('keeps the app and shows an error when disconnecting fails', async () => {
    routeFetch({
      'GET /api/v1/oauth/grants': () => ({ body: { grants: [grant], available: true } }),
      'DELETE /api/v1/oauth/grants/g1': () => ({ status: 500, body: { code: 'INTERNAL_ERROR', message: 'boom' } }),
    })
    const user = userEvent.setup()
    render(<ConnectedApps getCsrfToken={() => 'c'} />)
    await user.click(await screen.findByRole('button', { name: 'Trennen' }))
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Trennen' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(screen.getByText('Claude')).toBeInTheDocument()
  })
})
