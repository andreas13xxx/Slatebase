import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { CalendarOAuthCallbackPage } from './CalendarOAuthCallbackPage'

const ACCOUNT = { id: 'aaaaaaaaaaaa', provider: 'google', name: 'me@example.invalid', needsReauth: false }

describe('CalendarOAuthCallbackPage', () => {
  it('completes the sign-in once and offers to continue', async () => {
    const completeCalendarOAuth = vi.fn().mockResolvedValue({ account: ACCOUNT })
    const onDone = vi.fn()
    render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth }} pending={{ code: 'C1', state: 'S1', error: null }} onDone={onDone} />)
    expect(await screen.findByText(/me@example.invalid ist verbunden/)).toBeInTheDocument()
    expect(completeCalendarOAuth).toHaveBeenCalledWith('S1', 'C1')
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(onDone).toHaveBeenCalled()
  })

  it('does not call the server when the provider reported an error', () => {
    const completeCalendarOAuth = vi.fn()
    render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth }} pending={{ code: null, state: 'S', error: 'access_denied' }} onDone={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('abgebrochen')
    expect(completeCalendarOAuth).not.toHaveBeenCalled()
  })

  it('shows a specific message for a duplicate account and a generic one otherwise', async () => {
    const dup = vi.fn().mockRejectedValue({ code: 'CALENDAR_OAUTH_DUPLICATE', message: 'x' })
    const { unmount } = render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth: dup }} pending={{ code: 'C2', state: 'S2', error: null }} onDone={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('schon hinzugefügt')
    unmount()

    const other = vi.fn().mockRejectedValue(new Error('boom'))
    render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth: other }} pending={{ code: 'C3', state: 'S3', error: null }} onDone={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('fehlgeschlagen')
  })

  it('shares one call between repeated mounts of the same state', async () => {
    const completeCalendarOAuth = vi.fn().mockResolvedValue({ account: ACCOUNT })
    const pending = { code: 'C4', state: 'S4', error: null }
    const first = render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth }} pending={pending} onDone={vi.fn()} />)
    first.unmount()
    render(<CalendarOAuthCallbackPage apiClient={{ completeCalendarOAuth }} pending={pending} onDone={vi.fn()} />)
    await screen.findByRole('status')
    expect(completeCalendarOAuth).toHaveBeenCalledTimes(1)
  })
})
