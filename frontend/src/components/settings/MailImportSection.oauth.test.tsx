import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { AppProvider, useAppContext } from '../../state'
import { MailImportSection } from './MailImportSection'
import type { IApiClient } from '../../api'

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission: 'owner' }, { id: 'v2', name: 'Shared Vault', permission: 'write' }] as never })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const BASE = { vaultId: 'v1', host: 'imap.gmail.com', port: 993, secure: true, mailbox: 'INBOX', targetFolder: 'Mail', intervalMinutes: 15, enabled: false, createdAt: '', updatedAt: '' }
const OAUTH = { ...BASE, id: 'o1', name: 'me@example.invalid', username: 'me@example.invalid', authKind: 'oauth' as const, provider: 'google' as const }

const REDIRECT = 'https://slate.example.invalid/mail-oauth/callback'

function createApi(configs: unknown[], providers: Array<{ provider: string; configured: boolean }>, appsError?: Error) {
  return {
    listMailImportConfigs: vi.fn(async () => ({ configs })),
    getMailImportStatus: vi.fn(async (id: string) => ({ configId: id, lastRunAt: null, lastResult: null, lastError: null, lastFoundCount: 0, lastImportedCount: 0 })),
    getMailOAuthApps: vi.fn(async () => {
      if (appsError) throw appsError
      return { providers: providers.map((p) => ({ clientId: p.configured ? 'client-id' : '', secretSet: p.configured, ...p })), redirectUri: REDIRECT }
    }),
    setMailOAuthApp: vi.fn(async (provider: string, clientId: string) => ({
      providers: [{ provider, clientId, secretSet: true, configured: true }], redirectUri: REDIRECT,
    })),
    startMailOAuth: vi.fn(async () => ({ authUrl: 'javascript:alert(1)' })),
    updateMailImportConfig: vi.fn(async () => OAUTH),
  }
}

function renderSection(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <MailImportSection />
    </AppProvider>,
  )
}

describe('MailImportSection OAuth', () => {
  beforeEach(() => vi.clearAllMocks())

  it('enables a sign-in button only for providers the user has an OAuth app for, and says why', async () => {
    renderSection(createApi([], [{ provider: 'google', configured: true }, { provider: 'microsoft', configured: false }]))
    expect(await screen.findByRole('button', { name: 'Mit Google anmelden' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Mit Microsoft anmelden' })).toBeDisabled()
    expect(screen.getByText(/Trage zuerst Client-ID und Client-Secret/)).toBeInTheDocument()
  })

  it('shows the redirect address of the user apps and saves a new app without echoing the secret', async () => {
    const api = createApi([], [{ provider: 'google', configured: false }])
    renderSection(api)
    expect(await screen.findByDisplayValue(REDIRECT)).toHaveAttribute('readonly')
    fireEvent.change(screen.getByLabelText('Client-ID'), { target: { value: 'my-id' } })
    fireEvent.change(screen.getByLabelText('Client-Secret'), { target: { value: 'my-secret' } })
    fireEvent.submit(screen.getByRole('form', { name: 'OAuth-App Google' }))
    await waitFor(() => expect(api.setMailOAuthApp).toHaveBeenCalledWith('google', 'my-id', 'my-secret'))
    expect(await screen.findByText('Client-Secret gesetzt. Leer lassen, um es zu behalten.')).toBeInTheDocument()
    expect(screen.queryByDisplayValue('my-secret')).not.toBeInTheDocument()
  })

  it('keeps the stored secret when the secret field stays empty', async () => {
    const api = createApi([], [{ provider: 'google', configured: true }])
    renderSection(api)
    fireEvent.submit(await screen.findByRole('form', { name: 'OAuth-App Google' }))
    await waitFor(() => expect(api.setMailOAuthApp).toHaveBeenCalledWith('google', 'client-id', undefined))
  })

  it('says so when no public base address is configured', async () => {
    const api = createApi([], [{ provider: 'google', configured: false }])
    api.getMailOAuthApps.mockResolvedValueOnce({ providers: [{ provider: 'google', clientId: '', secretSet: false, configured: false }], redirectUri: null as unknown as string })
    renderSection(api)
    expect(await screen.findByText(/keine .{0,3}ffentliche Basis-Adresse|noch keine .{0,3}ffentliche Basis-Adresse/)).toBeInTheDocument()
  })

  it('hides sign-in and app settings when the apps cannot be read (not the owner)', async () => {
    renderSection(createApi([], [], new Error('Forbidden')))
    await screen.findByText('Postfach hinzufügen', { exact: false })
    expect(screen.queryByRole('button', { name: /anmelden/ })).not.toBeInTheDocument()
    // The reason is shown, not swallowed.
    expect(await screen.findByRole('alert')).toHaveTextContent('Forbidden')
  })

  it('never navigates to a non-http sign-in address', async () => {
    const api = createApi([], [{ provider: 'google', configured: true }])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Mit Google anmelden' }))
    await waitFor(() => expect(api.startMailOAuth).toHaveBeenCalledWith('google', 'v1', undefined))
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('offers a re-sign-in for an account whose sign-in expired', async () => {
    const api = createApi([{ ...OAUTH, needsReauth: true }], [{ provider: 'google', configured: true }])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: 'Neu anmelden' }))
    await waitFor(() => expect(api.startMailOAuth).toHaveBeenCalledWith('google', 'v1', 'o1'))
  })

  it('edits an OAuth account without sending server or sign-in fields', async () => {
    const api = createApi([OAUTH], [])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    expect(screen.queryByLabelText('Passwort')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Speichern/ }))
    await waitFor(() => expect(api.updateMailImportConfig).toHaveBeenCalled())
    const payload = api.updateMailImportConfig.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(Object.keys(payload[1])).not.toEqual(expect.arrayContaining(['host']))
    expect(payload[1]).not.toHaveProperty('password')
    expect(payload[1]).not.toHaveProperty('username')
  })
})

describe('MailImportSection password account', () => {
  const PASSWORD = { ...BASE, id: 'p1', name: 'Work', username: 'me', authKind: 'password' as const }

  beforeEach(() => vi.clearAllMocks())

  it('asks for the password again before saving a changed server', async () => {
    const api = createApi([PASSWORD], [])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    fireEvent.change(screen.getByLabelText('Host'), { target: { value: 'imap.other.invalid' } })
    fireEvent.click(screen.getByRole('button', { name: /Speichern/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Passwort neu eingeben')
    expect(api.updateMailImportConfig).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Passwort'), { target: { value: 'new-secret' } })
    fireEvent.click(screen.getByRole('button', { name: /Speichern/ }))
    await waitFor(() => expect(api.updateMailImportConfig).toHaveBeenCalled())
    const payload = api.updateMailImportConfig.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(payload[1]).toMatchObject({ host: 'imap.other.invalid', password: 'new-secret' })
  })

  it('saves other changes without asking for the password', async () => {
    const api = createApi([PASSWORD], [])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    fireEvent.click(screen.getByRole('button', { name: /Speichern/ }))
    await waitFor(() => expect(api.updateMailImportConfig).toHaveBeenCalled())
    const payload = api.updateMailImportConfig.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(payload[1]).not.toHaveProperty('password')
  })
})

describe('MailImportSection target vault', () => {
  const PASSWORD = { ...BASE, id: 'p1', name: 'Work', username: 'me', authKind: 'password' as const }

  beforeEach(() => vi.clearAllMocks())

  it('offers only vaults the user owns as target and sends the choice with the account', async () => {
    const api = createApi([PASSWORD], [])
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    const select = screen.getByLabelText('Ziel-Vault') as HTMLSelectElement
    expect([...select.options].map((o) => o.value)).toEqual(['v1'])
    fireEvent.click(screen.getByRole('button', { name: /Speichern/ }))
    await waitFor(() => expect(api.updateMailImportConfig).toHaveBeenCalled())
    const payload = api.updateMailImportConfig.mock.calls[0] as unknown as [string, Record<string, unknown>]
    expect(payload[1]).toMatchObject({ vaultId: 'v1' })
  })

  it('names the target vault of each account', async () => {
    renderSection(createApi([PASSWORD], []))
    expect(await screen.findByText('Ziel-Vault: My Vault')).toBeInTheDocument()
  })
})
