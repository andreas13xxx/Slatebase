import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { axe } from 'vitest-axe'
import { AppProvider, useAppContext } from '../../state'
import { dispatchWhatsAppUpdate } from '../../state/whatsappBridge'
import { WhatsAppSection } from './WhatsAppSection'
import type { IApiClient, WhatsAppConfigInfo, WhatsAppStatusInfo } from '../../api'

function VaultSeeder({ permission }: { permission: 'owner' | 'write' | 'read' }) {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission }] })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const CONFIG: WhatsAppConfigInfo = { vaultId: 'v1', folder: 'WhatsApp', timezone: 'Europe/Berlin', autoImport: false }
const STATUS: WhatsAppStatusInfo = { state: 'off', qr: null, linked: false, account: null, lastError: null, historyProgress: null, chats: 0, messages: 0, chatLimit: 2000 }

function createApi() {
  let current: WhatsAppStatusInfo = STATUS
  return {
    getWhatsAppConfig: vi.fn(async () => CONFIG),
    saveWhatsAppConfig: vi.fn(async (patch: Partial<WhatsAppConfigInfo>) => ({ ...CONFIG, ...patch })),
    getWhatsAppStatus: vi.fn(async () => current),
    connectWhatsApp: vi.fn(async () => (current = { ...STATUS, state: 'qr' as const, qr: '2@pairing,code' })),
    disconnectWhatsApp: vi.fn(async () => (current = STATUS)),
    logoutWhatsApp: vi.fn(async () => (current = STATUS)),
    resetWhatsApp: vi.fn(async () => (current = STATUS)),
    importWhatsApp: vi.fn(async () => ({ chats: 2, messages: 5, files: 3 })),
    fetchVaultTree: vi.fn(async () => ({ name: 'My Vault', path: '', type: 'directory', children: [] })),
  }
}

function renderSection(api: ReturnType<typeof createApi>, permission: 'owner' | 'write' | 'read' = 'owner') {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder permission={permission} />
      <WhatsAppSection />
    </AppProvider>,
  )
}

describe('WhatsAppSection', () => {
  it('warns about the risk before anything is linked', async () => {
    renderSection(createApi())
    expect(await screen.findByText(/inoffiziell|unofficial/i)).toBeTruthy()
  })

  it('offers only own vaults and saves the chosen one', async () => {
    const api = createApi()
    api.getWhatsAppConfig.mockResolvedValue({ ...CONFIG, vaultId: null })
    renderSection(api)
    const select = (await screen.findByLabelText(/Ziel-Vault|Target vault/)) as HTMLSelectElement
    await waitFor(() => expect(Array.from(select.options).map((o) => o.value)).toContain('v1'))
    fireEvent.change(select, { target: { value: 'v1' } })
    await waitFor(() => expect(api.saveWhatsAppConfig).toHaveBeenCalledWith({ vaultId: 'v1' }))
  })

  it('shows a hint and a disabled select without an own vault', async () => {
    renderSection(createApi(), 'write')
    expect(await screen.findByText(/brauchst einen eigenen Vault|need a vault of your own/i)).toBeTruthy()
    expect((screen.getByLabelText(/Ziel-Vault|Target vault/) as HTMLSelectElement).disabled).toBe(true)
  })

  it('links the phone: connect shows the pairing code, logout asks the server to unlink', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Telefon verbinden|Link phone/ }))
    expect(await screen.findByRole('img', { name: /QR-Code|QR code/ })).toBeTruthy()
    expect(api.connectWhatsApp).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: /Abmelden und alles löschen|Log out and delete everything/ }))
    await waitFor(() => expect(api.logoutWhatsApp).toHaveBeenCalledTimes(1))
  })

  it('resets everything only after a confirmation, then reads the defaults again', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Alles zurücksetzen|Reset everything/ }))
    expect(api.resetWhatsApp).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: /^(Zurücksetzen|Reset)$/ }))
    await waitFor(() => expect(api.resetWhatsApp).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(api.getWhatsAppConfig).toHaveBeenCalledTimes(2))
  })

  it('does not reset when the confirmation is cancelled', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Alles zurücksetzen|Reset everything/ }))
    fireEvent.click(await screen.findByRole('button', { name: /Abbrechen|Cancel/ }))
    expect(api.resetWhatsApp).not.toHaveBeenCalled()
  })

  it('saves the automatic import switch', async () => {
    const api = createApi()
    renderSection(api)
    const box = (await screen.findByLabelText(/Automatisch importieren|Import automatically/)) as HTMLInputElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.click(box)
    await waitFor(() => expect(api.saveWhatsAppConfig).toHaveBeenCalledWith({ autoImport: true }))
    await waitFor(() => expect(box.checked).toBe(true))
  })

  it('reads the link state again as soon as the server reports a change', async () => {
    const api = createApi()
    renderSection(api)
    await screen.findByLabelText(/Zielordner|Target folder/)
    const before = api.getWhatsAppStatus.mock.calls.length
    act(() => dispatchWhatsAppUpdate({ kind: 'status' }))
    await waitFor(() => expect(api.getWhatsAppStatus.mock.calls.length).toBeGreaterThan(before))
    act(() => dispatchWhatsAppUpdate({ kind: 'message', chatId: 'x@s.whatsapp.net' }))
  })

  it('saves folder and time zone', async () => {
    const api = createApi()
    renderSection(api)
    const folder = (await screen.findByLabelText(/Zielordner|Target folder/)) as HTMLInputElement
    await waitFor(() => expect(folder.value).toBe('WhatsApp'))
    fireEvent.change(folder, { target: { value: 'Chats' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Speichern|Save)$/ }))
    await waitFor(() => expect(api.saveWhatsAppConfig).toHaveBeenCalledWith({ folder: 'Chats', timezone: 'Europe/Berlin' }))
  })

  it('imports once there are stored messages and reports the result', async () => {
    const api = createApi()
    api.getWhatsAppStatus.mockResolvedValue({ ...STATUS, linked: true, chats: 2, messages: 5 })
    renderSection(api)
    const button = await screen.findByRole('button', { name: /In den Vault importieren|Import into the vault/ })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    expect(await screen.findByText(/5 Nachrichten aus 2 Chats|5 messages from 2 chats/)).toBeTruthy()
    expect(api.importWhatsApp).toHaveBeenCalledTimes(1)
  })

  it('shows the reason when the link cannot be started', async () => {
    const api = createApi()
    api.connectWhatsApp.mockRejectedValueOnce(new Error('Feature ist aus'))
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Telefon verbinden|Link phone/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Feature ist aus')
  })

  it('has no axe violations', async () => {
    const api = createApi()
    const { container } = renderSection(api)
    await screen.findByLabelText(/Zielordner|Target folder/)
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})
