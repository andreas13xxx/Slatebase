import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MailOAuthCallbackPage } from './MailOAuthCallbackPage'

const CONFIG = { id: 'c1', name: 'me@example.invalid', enabled: false }

describe('MailOAuthCallbackPage', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('completes the sign-in once and offers to continue', async () => {
    const completeMailOAuth = vi.fn().mockResolvedValue({ config: CONFIG })
    const onDone = vi.fn()
    render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth }} pending={{ code: 'C1', state: 'S1', error: null }} onDone={onDone} />)
    expect(await screen.findByText(/me@example.invalid ist verbunden/)).toBeInTheDocument()
    expect(completeMailOAuth).toHaveBeenCalledWith('S1', 'C1')
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(onDone).toHaveBeenCalled()
  })

  it('does not call the server when the provider reported an error', () => {
    const completeMailOAuth = vi.fn()
    render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth }} pending={{ code: null, state: 'S', error: 'access_denied' }} onDone={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('abgebrochen')
    expect(completeMailOAuth).not.toHaveBeenCalled()
  })

  it('shows a specific message for a duplicate account and a generic one otherwise', async () => {
    const dup = vi.fn().mockRejectedValue({ code: 'MAIL_OAUTH_DUPLICATE', message: 'x' })
    const { unmount } = render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth: dup }} pending={{ code: 'C2', state: 'S2', error: null }} onDone={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('schon hinzugefügt')
    unmount()

    const other = vi.fn().mockRejectedValue(new Error('boom'))
    render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth: other }} pending={{ code: 'C3', state: 'S3', error: null }} onDone={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('fehlgeschlagen')
  })

  it('shares one call between repeated mounts of the same state', async () => {
    const completeMailOAuth = vi.fn().mockResolvedValue({ config: CONFIG })
    const pending = { code: 'C4', state: 'S4', error: null }
    const first = render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth }} pending={pending} onDone={vi.fn()} />)
    first.unmount()
    render(<MailOAuthCallbackPage apiClient={{ completeMailOAuth }} pending={pending} onDone={vi.fn()} />)
    await screen.findByRole('status')
    expect(completeMailOAuth).toHaveBeenCalledTimes(1)
  })
})
