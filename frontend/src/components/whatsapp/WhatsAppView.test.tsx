import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AppProvider } from '../../state'
import { dispatchWhatsAppUpdate } from '../../state/whatsappBridge'
import { WhatsAppView } from './WhatsAppView'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppStatusInfo } from '../../api'

const CHATS: WhatsAppChatInfo[] = [
  { id: '4915111@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 2, unread: 3 },
  { id: '123-1@g.us', name: 'Familie', isGroup: true, lastTs: 1_600_000_000, count: 1, unread: 0 },
  { id: '4915222@s.whatsapp.net', name: '', isGroup: false, lastTs: 0, count: 0, unread: 0 },
]
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessageInfo> = {}): WhatsAppMessageInfo => ({ id, ts, fromMe: false, sender: '4915111@s.whatsapp.net', kind: 'text', text: id, ...extra })

const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 3, messages: 4 }

function createApi() {
  return {
    getWhatsAppStatus: vi.fn(async () => STATUS),
    markWhatsAppChatRead: vi.fn(async () => {}),
    sendWhatsAppMessage: vi.fn(async () => {}),
    fetchWhatsAppMedia: vi.fn(async () => new Blob(['x'], { type: 'image/png' })),
    listWhatsAppChats: vi.fn(async () => CHATS),
    getWhatsAppMessages: vi.fn(async (chatId: string, _limit: number, before?: number) => {
      if (before !== undefined) return { messages: [msg('old', 1_699_000_000)], hasMore: false }
      return chatId.endsWith('@g.us')
        ? { messages: [msg('g1', 1_600_000_000, { senderName: 'Bob' })], hasMore: false }
        : { messages: [msg('m1', 1_700_000_000), msg('m2', 1_700_000_100, { fromMe: true, kind: 'image', text: 'Urlaub' })], hasMore: true }
    }),
  }
}

function renderView(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <WhatsAppView />
    </AppProvider>,
  )
}

describe('WhatsAppView', () => {
  it('lists the chats, falls back to the number for an unnamed one, and filters', async () => {
    renderView(createApi())
    expect(await screen.findByText('Anna')).toBeTruthy()
    expect(screen.getByText('Familie')).toBeTruthy()
    expect(screen.getByText('4915222')).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'fam' } })
    expect(screen.queryByText('Anna')).toBeNull()
    expect(screen.getByText('Familie')).toBeTruthy()
  })

  it('opens a chat, shows messages with media label and own ones, and loads older ones', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    expect(await screen.findByText('m1')).toBeTruthy()
    expect(screen.getByText('Urlaub')).toBeTruthy()
    expect(screen.getByText(/\[(Bild|Image)\]/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Ältere Nachrichten|older messages/i }))
    expect(await screen.findByText('old')).toBeTruthy()
    expect(api.getWhatsAppMessages).toHaveBeenLastCalledWith('4915111@s.whatsapp.net', 50, 1_700_000_000)
    expect(screen.queryByRole('button', { name: /Ältere Nachrichten|older messages/i })).toBeNull()
  })

  it('writes a message with Enter, sends it and shows the chat again', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    const box = (await screen.findByLabelText(/Nachricht schreiben|Write a message/)) as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.change(box, { target: { value: ' Hallo Anna ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(api.sendWhatsAppMessage).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'Hallo Anna'))
    await waitFor(() => expect(box.value).toBe(''))
    await waitFor(() => expect(api.getWhatsAppMessages.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3000 })
  })

  it('does not send on Shift+Enter or an empty text', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const box = (await screen.findByLabelText(/Nachricht schreiben|Write a message/)) as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.change(box, { target: { value: 'a' } })
    fireEvent.keyDown(box, { key: 'Enter', shiftKey: true })
    fireEvent.change(box, { target: { value: '   ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(api.sendWhatsAppMessage).not.toHaveBeenCalled()
  })

  it('shows why a send failed', async () => {
    const api = createApi()
    api.sendWhatsAppMessage.mockRejectedValueOnce(new Error('WhatsApp ist nicht verbunden'))
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const box = (await screen.findByLabelText(/Nachricht schreiben|Write a message/)) as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.change(box, { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Senden|Send)$/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('nicht verbunden')
    expect(box.value).toBe('x')
  })

  it('disables writing and explains why while the phone is not connected', async () => {
    const api = createApi()
    api.getWhatsAppStatus.mockResolvedValue({ ...STATUS, state: 'off' })
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    expect(await screen.findByText(/Telefon verbunden sein|phone has to be connected/)).toBeTruthy()
    expect((screen.getByLabelText(/Nachricht schreiben|Write a message/) as HTMLTextAreaElement).disabled).toBe(true)
  })

  it('shows a stored medium instead of its label', async () => {
    const api = createApi()
    api.getWhatsAppMessages.mockResolvedValueOnce({ messages: [msg('p1', 1_700_000_000, { kind: 'image', text: 'Foto', media: { file: 'p1.png', mime: 'image/png', size: 1 } })], hasMore: false })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    expect(await screen.findByRole('img', { name: 'p1.png' })).toBeTruthy()
    expect(api.fetchWhatsAppMedia).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'p1')
    expect(screen.queryByText(/\[(Bild|Image)\]/)).toBeNull()
  })

  it('shows an unread badge, and opening the chat marks it read', async () => {
    const api = createApi()
    renderView(api)
    expect(await screen.findByLabelText(/3 ungelesen|3 unread/)).toBeTruthy()
    fireEvent.click(screen.getByText('Anna'))
    expect(api.markWhatsAppChatRead).toHaveBeenCalledWith('4915111@s.whatsapp.net')
    await waitFor(() => expect(screen.queryByLabelText(/3 ungelesen|3 unread/)).toBeNull())
  })

  it('adds a message that arrives live to the open chat, marks it read and refreshes the list', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    api.getWhatsAppMessages.mockResolvedValueOnce({ messages: [msg('m1', 1_700_000_000), msg('live', 1_700_000_200)], hasMore: false })
    const lists = api.listWhatsAppChats.mock.calls.length
    act(() => dispatchWhatsAppUpdate({ kind: 'message', chatId: '4915111@s.whatsapp.net' }))
    expect(await screen.findByText('live')).toBeTruthy()
    expect(screen.getByText('m1')).toBeTruthy()
    await waitFor(() => expect(api.listWhatsAppChats.mock.calls.length).toBeGreaterThan(lists))
    expect(api.markWhatsAppChatRead).toHaveBeenCalledTimes(2)
  })

  it('only refreshes the list for a message in another chat', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    const reads = api.getWhatsAppMessages.mock.calls.length
    act(() => dispatchWhatsAppUpdate({ kind: 'message', chatId: '123-1@g.us' }))
    await waitFor(() => expect(api.listWhatsAppChats.mock.calls.length).toBeGreaterThan(1))
    expect(api.getWhatsAppMessages.mock.calls.length).toBe(reads)
    expect(api.markWhatsAppChatRead).toHaveBeenCalledTimes(1)
  })

  it('reads the state again when the link changes', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Anna')
    const before = api.getWhatsAppStatus.mock.calls.length
    act(() => dispatchWhatsAppUpdate({ kind: 'status' }))
    await waitFor(() => expect(api.getWhatsAppStatus.mock.calls.length).toBeGreaterThan(before))
  })

  it('names the sender in a group', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Familie'))
    expect(await screen.findByText('Bob')).toBeTruthy()
  })

  it('shows why the list could not load', async () => {
    const api = createApi()
    api.listWhatsAppChats.mockRejectedValueOnce(new Error('Feature aus'))
    renderView(api)
    expect((await screen.findByRole('alert')).textContent).toContain('Feature aus')
  })

  it('says so when there are no chats yet', async () => {
    const api = createApi()
    api.listWhatsAppChats.mockResolvedValueOnce([])
    renderView(api)
    await waitFor(() => expect(screen.getByText(/Noch keine Chats|No chats stored/)).toBeTruthy())
  })

  it('has no axe violations', async () => {
    const { container } = renderView(createApi())
    await screen.findByText('Anna')
    expect(await axe(container)).toHaveNoViolations()
  })
})
