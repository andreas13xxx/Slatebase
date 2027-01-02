import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo } from '../../api'

const CHATS: WhatsAppChatInfo[] = [
  { id: '4915111@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 1, count: 1, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false },
  { id: '123-1@g.us', name: 'Familie', isGroup: true, lastTs: 2, count: 3, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false },
]
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessageInfo> = {}): WhatsAppMessageInfo => ({ id, ts, fromMe: false, sender: '4915111@s.whatsapp.net', senderName: 'Anna', kind: 'text', text: id, ...extra })

describe('WhatsAppView group avatars and menu', () => {
  beforeEach(() => {
    resetWhatsAppAvatars()
    URL.createObjectURL = vi.fn(() => 'blob:a')
    URL.revokeObjectURL = vi.fn()
  })

  function api() {
    return {
      getWhatsAppStatus: vi.fn(async () => ({ state: 'open', qr: null, linked: true, account: '1', lastError: null, historyProgress: null, chats: 2, messages: 3 })),
      markWhatsAppChatRead: vi.fn(async () => {}),
      listWhatsAppChats: vi.fn(async () => CHATS),
      fetchWhatsAppAvatar: vi.fn(async () => new Blob(['x'])),
      fetchWhatsAppMedia: vi.fn(async () => new Blob(['x'])),
      getWhatsAppPreviewReload: vi.fn(async () => ({ state: 'idle' as const, missing: 0, filled: 0, reason: null })),
      loadWhatsAppMedia: vi.fn(async () => ({ mime: 'image/jpeg', size: 4 })),
      getWhatsAppMessages: vi.fn(async () => ({
        messages: [msg('a1', 10), msg('b1', 11, { fromMe: true }), msg('a2', 12), msg('b2', 13, { fromMe: true }), msg('a3', 14, { mediaLoadable: true, kind: 'document', text: '' })],
        hasMore: false,
      })),
    }
  }

  it('fetches the picture of a sender that is a stored chat once, though it has several runs', async () => {
    const a = api()
    const { container } = render(<AppProvider apiClient={a as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    fireEvent.click(await screen.findByText('Familie'))
    await screen.findByText('a1')
    await waitFor(() => expect(container.querySelectorAll('.whatsapp-message-row img.whatsapp-avatar__img').length).toBeGreaterThanOrEqual(2))
    const calls = a.fetchWhatsAppAvatar.mock.calls.filter((c) => (c as unknown[])[0] === '4915111@s.whatsapp.net')
    expect(calls).toHaveLength(1)
  })

  it('loads a medium from the message menu', async () => {
    const a = api()
    render(<AppProvider apiClient={a as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    fireEvent.click(await screen.findByText('Familie'))
    await screen.findByText('a1')
    await waitFor(() => expect(a.getWhatsAppStatus).toHaveBeenCalled())
    const buttons = await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ })
    fireEvent.click(buttons[buttons.length - 1]!)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: /Medium laden|Load media/ }))
    await waitFor(() => expect(a.loadWhatsAppMedia).toHaveBeenCalledWith('123-1@g.us', 'a3'))
  })

  it('shows the stored name of a group sender on a message that carries none, not the number', async () => {
    const a = api()
    a.getWhatsAppMessages.mockResolvedValue({ messages: [msg('x1', 10, { sender: '4915111@s.whatsapp.net', kind: 'image', text: '' })].map(({ senderName: _name, ...rest }) => rest as WhatsAppMessageInfo), hasMore: false })
    const { container } = render(<AppProvider apiClient={a as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    fireEvent.click(await screen.findByText('Familie'))
    await waitFor(() => expect(container.querySelector('.whatsapp-message__sender')?.textContent).toBe('Anna'))
  })

  it('deletes a message for me after a confirmation and drops it from the list', async () => {
    const a = { ...api(), deleteWhatsAppMessage: vi.fn(async () => {}) }
    render(<AppProvider apiClient={a as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    fireEvent.click(await screen.findByText('Familie'))
    await screen.findByText('a1')
    const buttons = await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ })
    fireEvent.click(buttons[0]!)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: /Für mich löschen|Delete for me/ }))
    expect(a.deleteWhatsAppMessage).not.toHaveBeenCalled()
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^(Löschen|Delete)$/ }))
    await waitFor(() => expect(a.deleteWhatsAppMessage).toHaveBeenCalledWith('123-1@g.us', 'a1', 'me'))
    await waitFor(() => expect(screen.queryByText('a1')).toBeNull())
  })

  it('offers delete for everyone only on an own message', async () => {
    const a = { ...api(), deleteWhatsAppMessage: vi.fn(async () => {}) }
    render(<AppProvider apiClient={a as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    fireEvent.click(await screen.findByText('Familie'))
    await screen.findByText('a1')
    const buttons = await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ })
    fireEvent.click(buttons[0]!)
    expect(within(await screen.findByRole('menu')).queryByRole('button', { name: /Für alle löschen|Delete for everyone/ })).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(buttons[1]!)
    expect(within(await screen.findByRole('menu')).getByRole('button', { name: /Für alle löschen|Delete for everyone/ })).toBeTruthy()
  })
})
