import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { useEffect } from 'react'
import { AppProvider, useAppContext } from '../../state'
import { MailView } from './MailView'
import type { IApiClient } from '../../api'

const showToast = vi.fn()
vi.mock('../ToastNotification', () => ({ showToast: (...args: unknown[]) => showToast(...args) }))

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault' }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const ACCOUNT = { id: 'a1', vaultId: 'v1', name: 'Work', host: 'h', port: 993, secure: true, username: 'u', mailbox: 'INBOX', targetFolder: '', intervalMinutes: 15, enabled: true, createdAt: '', updatedAt: '' }

function createApi(overrides: Record<string, unknown> = {}) {
  return {
    listMailImportConfigs: vi.fn(async () => ({ configs: [ACCOUNT] })),
    getMailImportMailboxTree: vi.fn(async () => ({
      tree: [
        { path: 'Archive', name: 'Archive', selectable: true, children: [] },
        { path: 'INBOX', name: 'INBOX', selectable: true, children: [] },
      ],
    })),
    listMailMessages: vi.fn(async () => ({
      nextBefore: null,
      messages: [
        { uid: 2, subject: 'Second', from: '"Bob" <bob@example.invalid>', date: '2026-01-02T10:00:00.000Z', seen: false, hasAttachment: true, size: 1, messageId: '<2>', imported: false },
        { uid: 1, subject: 'First', from: 'ann@example.invalid', date: '2026-01-01T10:00:00.000Z', seen: true, hasAttachment: false, size: 1, messageId: '<1>', imported: true },
      ],
    })),
    getMailMessage: vi.fn(async (_v: string, _c: string, _f: string, uid: number) => ({
      subject: uid === 2 ? 'Second' : 'First', from: 'bob@example.invalid', to: 'me@example.invalid', cc: '',
      date: '2026-01-02T10:00:00.000Z', text: 'Plain body', html: '', attachments: [{ index: 0, filename: 'a.txt', contentType: 'text/plain', size: 9 }],
    })),
    importMailMessages: vi.fn(async (_v: string, _c: string, _f: string, uids: number[]) => ({
      results: uids.map((uid) => ({ uid, status: 'imported', notePath: `Mail/${uid}.md` })),
    })),
    downloadMailAttachment: vi.fn(),
    ...overrides,
  }
}

function renderView(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <MailView onOpenNote={vi.fn()} />
    </AppProvider>,
  )
}

describe('MailView', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows a hint when no account is set up', async () => {
    renderView(createApi({ listMailImportConfigs: vi.fn(async () => ({ configs: [] })) }))
    expect(await screen.findByText('Noch kein Mail-Konto eingerichtet.')).toBeInTheDocument()
  })

  it('opens INBOX by default and lists its messages with badges', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Second')
    expect(api.listMailMessages).toHaveBeenCalledWith('v1', 'a1', 'INBOX', expect.anything())
    expect(screen.getByText('Importiert')).toBeInTheDocument()
    expect(screen.getByText('Ungelesen')).toBeInTheDocument()
  })

  it('reads a mail without importing and without any flag call', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Second/ }))
    expect(await screen.findByText('Plain body')).toBeInTheDocument()
    expect(api.getMailMessage).toHaveBeenCalledWith('v1', 'a1', 'INBOX', 2, expect.anything())
    expect(api.importMailMessages).not.toHaveBeenCalled()
  })

  it('imports the open mail by click and marks it imported', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Second/ }))
    await screen.findByText('Plain body')
    fireEvent.click(screen.getByRole('button', { name: 'Importieren' }))
    await waitFor(() => expect(api.importMailMessages).toHaveBeenCalledWith('v1', 'a1', 'INBOX', [2], { markSeen: false, force: false }))
    await waitFor(() => expect(screen.getAllByText('Importiert')).toHaveLength(2))
    expect(await screen.findByRole('button', { name: 'Notiz öffnen' })).toBeInTheDocument()
  })

  it('asks before importing an already imported mail again', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /First/ }))
    await screen.findByText('Plain body')
    fireEvent.click(screen.getByRole('button', { name: 'Importieren' }))
    expect(await screen.findByText('Erneut importieren?')).toBeInTheDocument()
    expect(api.importMailMessages).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut importieren' }))
    await waitFor(() => expect(api.importMailMessages).toHaveBeenCalledWith('v1', 'a1', 'INBOX', [1], { markSeen: false, force: true }))
  })

  it('imports a multi-selection with one request', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Second')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mail auswählen: Second' }))
    fireEvent.click(screen.getByRole('button', { name: 'Auswahl importieren (1)' }))
    await waitFor(() => expect(api.importMailMessages).toHaveBeenCalledWith('v1', 'a1', 'INBOX', [2], { markSeen: false, force: false }))
  })

  it('shows an error with a retry when the folder list fails', async () => {
    const api = createApi()
    api.getMailImportMailboxTree.mockRejectedValueOnce(new Error('Login failed'))
    renderView(api)
    expect(await screen.findByRole('alert')).toHaveTextContent('Login failed')
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await screen.findByText('Second')
  })

  it('has no accessibility violations', async () => {
    const api = createApi()
    const { container } = renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Second/ }))
    await screen.findByText('Plain body')
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)
})
