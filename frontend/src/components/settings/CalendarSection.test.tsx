import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { useEffect } from 'react'
import { AppProvider, useAppContext } from '../../state'
import { CalendarSection } from './CalendarSection'
import type { IApiClient } from '../../api'

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault' }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const OK = { id: 'aaaaaaaaaaaa', provider: 'google', name: 'me@example.invalid', needsReauth: false }
const EXPIRED = { id: 'bbbbbbbbbbbb', provider: 'google', name: 'old@example.invalid', needsReauth: true }

function createApi(overrides: Record<string, unknown> = {}) {
  return {
    listCalendarAccounts: vi.fn(async () => ({ accounts: [OK, EXPIRED] })),
    getCalendarOAuthProviders: vi.fn(async () => ({ providers: [{ provider: 'google', configured: true }] })),
    startCalendarOAuth: vi.fn(async () => ({ authUrl: 'https://accounts.example.invalid/auth' })),
    deleteCalendarAccount: vi.fn(async () => undefined),
    ...overrides,
  }
}

function renderSection(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <CalendarSection />
    </AppProvider>,
  )
}

describe('CalendarSection', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists the accounts and offers a new sign-in only for the expired one', async () => {
    renderSection(createApi())
    expect(await screen.findByText('me@example.invalid')).toBeInTheDocument()
    expect(screen.getByText('old@example.invalid')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Neu anmelden' })).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Google-Konto verbinden' })).toBeInTheDocument()
  })

  it('says so when the server has no Google app set up', async () => {
    renderSection(createApi({ getCalendarOAuthProviders: vi.fn(async () => ({ providers: [{ provider: 'google', configured: false }] })) }))
    expect(await screen.findByText(/nicht eingerichtet/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Google-Konto verbinden' })).toBeNull()
  })

  it('starts a sign-in for the vault and names the reason when it fails', async () => {
    const api = createApi({ startCalendarOAuth: vi.fn().mockRejectedValue(new Error('Too many sign-ins in progress')) })
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Google-Konto verbinden' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many sign-ins in progress')
    expect(api.startCalendarOAuth).toHaveBeenCalledWith('v1', 'google', undefined)
  })

  it('removes an account only after the confirmation', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Konto me@example.invalid entfernen' }))
    expect(api.deleteCalendarAccount).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Bestätigen' }))
    await waitFor(() => expect(api.deleteCalendarAccount).toHaveBeenCalledWith('v1', OK.id))
  })

  it('names the reason when the accounts cannot be loaded', async () => {
    renderSection(createApi({ listCalendarAccounts: vi.fn().mockRejectedValue(new Error('Forbidden: owner only')) }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden: owner only')
  })

  it('has no accessibility violations', async () => {
    const { container } = renderSection(createApi())
    await screen.findByText('me@example.invalid')
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})
