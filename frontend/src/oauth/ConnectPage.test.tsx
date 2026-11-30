import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { axe } from 'vitest-axe'
import { routeFetch, bodyOf } from '../account/test-helpers'
import { ConnectPage } from './ConnectPage'
import type { AuthorizeParams } from './oauthApi'
import { PENDING_CONNECT_KEY } from './pendingConnect'

vi.mock('../state/authContext', () => ({
  useAuthContext: () => ({ authState: { user: { username: 'andreas' } } }),
}))

const params: AuthorizeParams = {
  client_id: 'abc',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  response_type: 'code',
  code_challenge: 'x'.repeat(43),
  code_challenge_method: 'S256',
  scope: 'mcp:read mcp:write',
  state: 'st',
}

const view = { clientName: 'Claude', redirectHost: 'claude.ai', requestedScope: ['mcp:read', 'mcp:write'] }
const assign = vi.fn()

beforeEach(() => {
  vi.stubGlobal('location', { ...window.location, assign })
  assign.mockClear()
  sessionStorage.setItem(PENDING_CONNECT_KEY, 'pending')
})

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

function renderPage(onClose = vi.fn()) {
  return render(<ConnectPage getCsrfToken={() => 'csrf-1'} params={params} onClose={onClose} />)
}

describe('ConnectPage', () => {
  it('shows who asks, the unverified-name warning and the redirect host, with write unticked', async () => {
    routeFetch({ 'GET /api/v1/oauth/authorize/request': () => ({ body: view }) })
    renderPage()

    expect(await screen.findByText(/„Claude" möchte als andreas auf Ihre Vaults zugreifen/)).toBeInTheDocument()
    expect(screen.getByText(/claude\.ai/)).toBeInTheDocument()
    expect(screen.getByText(/nicht geprüft/)).toBeInTheDocument()
    expect(screen.getByLabelText('Notizen lesen und durchsuchen')).toBeChecked()
    expect(screen.getByLabelText('Notizen lesen und durchsuchen')).toBeDisabled()
    expect(screen.getByLabelText('Notizen schreiben, verschieben und löschen')).not.toBeChecked()
  })

  it('only offers write when the app asked for it', async () => {
    routeFetch({ 'GET /api/v1/oauth/authorize/request': () => ({ body: { ...view, requestedScope: ['mcp:read'] } }) })
    renderPage()
    await screen.findByText(/möchte/)
    expect(screen.queryByLabelText('Notizen schreiben, verschieben und löschen')).not.toBeInTheDocument()
  })

  it('approves read-only by default and follows the server redirect', async () => {
    const { calls } = routeFetch({
      'GET /api/v1/oauth/authorize/request': () => ({ body: view }),
      'POST /api/v1/oauth/authorize/decision': () => ({ body: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?code=c&state=st' } }),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Erlauben' }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=c&state=st'))
    const post = calls.find((c) => c.key.startsWith('POST'))!
    expect(bodyOf(post.init)).toMatchObject({ approve: true, granted_scope: ['mcp:read'], client_id: 'abc' })
    expect((post.init!.headers as Record<string, string>)['X-CSRF-Token']).toBe('csrf-1')
    expect(sessionStorage.getItem(PENDING_CONNECT_KEY)).toBeNull()
  })

  it('sends write only after the user ticks it', async () => {
    const { calls } = routeFetch({
      'GET /api/v1/oauth/authorize/request': () => ({ body: view }),
      'POST /api/v1/oauth/authorize/decision': () => ({ body: { redirectTo: 'https://claude.ai/cb?code=c' } }),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByLabelText('Notizen schreiben, verschieben und löschen'))
    await user.click(screen.getByRole('button', { name: 'Erlauben' }))
    await waitFor(() => expect(assign).toHaveBeenCalled())
    expect(bodyOf(calls.find((c) => c.key.startsWith('POST'))!.init)).toMatchObject({ granted_scope: ['mcp:read', 'mcp:write'] })
  })

  it('denies without sending scopes', async () => {
    const { calls } = routeFetch({
      'GET /api/v1/oauth/authorize/request': () => ({ body: view }),
      'POST /api/v1/oauth/authorize/decision': () => ({ body: { redirectTo: 'https://claude.ai/cb?error=access_denied' } }),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Ablehnen' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied'))
    const body = bodyOf(calls.find((c) => c.key.startsWith('POST'))!.init) as Record<string, unknown>
    expect(body['approve']).toBe(false)
    expect(body).not.toHaveProperty('granted_scope')
  })

  it('refuses to follow a non-http redirect from the server', async () => {
    routeFetch({
      'GET /api/v1/oauth/authorize/request': () => ({ body: view }),
      'POST /api/v1/oauth/authorize/decision': () => ({ body: { redirectTo: 'javascript:alert(1)' } }),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Erlauben' }))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })

  it('shows a fatal error without any way to answer the client', async () => {
    routeFetch({ 'GET /api/v1/oauth/authorize/request': () => ({ status: 400, body: { error: 'invalid_client', error_description: 'Unknown client', redirectTo: null } }) })
    const onClose = vi.fn()
    const user = userEvent.setup()
    renderPage(onClose)
    expect(await screen.findByRole('alert')).toHaveTextContent('Unknown client')
    expect(screen.queryByRole('button', { name: 'Zurück zur App' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Zu Slatebase' }))
    expect(onClose).toHaveBeenCalled()
    expect(sessionStorage.getItem(PENDING_CONNECT_KEY)).toBeNull()
  })

  it('lets the user report a recoverable error back to the app', async () => {
    routeFetch({
      'GET /api/v1/oauth/authorize/request': () => ({
        status: 400,
        body: { error: 'invalid_request', error_description: 'PKCE required', redirectTo: 'https://claude.ai/cb?error=invalid_request' },
      }),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Zurück zur App' }))
    expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=invalid_request')
  })

  it('has no axe violations', async () => {
    routeFetch({ 'GET /api/v1/oauth/authorize/request': () => ({ body: view }) })
    const { container } = renderPage()
    await screen.findByText(/möchte/)
    expect(await axe(container)).toHaveNoViolations()
  })
})
