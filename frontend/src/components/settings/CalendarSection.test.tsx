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

const REDIRECT = 'https://slate.example.invalid/calendar-oauth/callback'
const APP = { provider: 'google', clientId: 'client-id', secretSet: true, configured: true }

function createApi(overrides: Record<string, unknown> = {}) {
  return {
    listCalendarAccounts: vi.fn(async () => ({ accounts: [OK, EXPIRED] })),
    getCalendarOAuthApps: vi.fn(async () => ({ providers: [APP], redirectUri: REDIRECT })),
    setCalendarOAuthApp: vi.fn(async (_v: string, _p: string, clientId: string) => ({ providers: [{ ...APP, clientId }], redirectUri: REDIRECT })),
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

  it('disables the sign-in and says why when the vault has no Google app yet', async () => {
    renderSection(createApi({ getCalendarOAuthApps: vi.fn(async () => ({ providers: [{ ...APP, clientId: '', secretSet: false, configured: false }], redirectUri: REDIRECT })) }))
    expect(await screen.findByText(/Trage zuerst Client-ID und Client-Secret/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Google-Konto verbinden' })).toBeDisabled()
  })

  it('shows the redirect address and saves the vault app, keeping the stored secret when left empty', async () => {
    const api = createApi()
    renderSection(api)
    expect(await screen.findByDisplayValue(REDIRECT)).toHaveAttribute('readonly')
    fireEvent.change(screen.getByLabelText('Client-ID'), { target: { value: 'new-id' } })
    fireEvent.submit(screen.getByRole('form', { name: 'OAuth-App Google' }))
    await waitFor(() => expect(api.setCalendarOAuthApp).toHaveBeenCalledWith('v1', 'google', 'new-id', undefined))
    expect(await screen.findByText('Gespeichert.')).toBeInTheDocument()
  })

  it('drops a typed but unsaved secret when the vault changes', async () => {
    function Switcher() {
      const { dispatch } = useAppContext()
      return <button onClick={() => { dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'A' }, { id: 'v2', name: 'B' }] }); dispatch({ type: 'VAULT_SELECTED', payload: 'v2' }) }}>switch</button>
    }
    render(
      <AppProvider apiClient={createApi() as unknown as IApiClient}>
        <VaultSeeder />
        <Switcher />
        <CalendarSection />
      </AppProvider>,
    )
    fireEvent.change(await screen.findByLabelText('Client-Secret'), { target: { value: 'typed-for-v1' } })
    fireEvent.click(screen.getByText('switch'))
    await waitFor(() => expect(screen.getByLabelText('Client-Secret')).toHaveValue(''))
  })

  it('names the missing public base address', async () => {
    renderSection(createApi({ getCalendarOAuthApps: vi.fn(async () => ({ providers: [APP], redirectUri: null })) }))
    expect(await screen.findByText(/noch keine .{0,3}ffentliche Basis-Adresse/)).toBeInTheDocument()
  })

  it('names the reason when saving fails', async () => {
    renderSection(createApi({ setCalendarOAuthApp: vi.fn().mockRejectedValue(new Error('Forbidden: owner only')) }))
    fireEvent.submit(await screen.findByRole('form', { name: 'OAuth-App Google' }))
    expect(await screen.findByText('Forbidden: owner only')).toBeInTheDocument()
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
