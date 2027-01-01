import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { dispatchWhatsAppUpdate } from '../../state/whatsappBridge'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppStatusInfo } from '../../api'

const CHAT: WhatsAppChatInfo = { id: '4915111@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 3, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false }
const msg = (id: string, extra: Partial<WhatsAppMessageInfo> = {}): WhatsAppMessageInfo => ({ id, ts: 1_700_000_000, fromMe: false, sender: CHAT.id, kind: 'text', text: id, ...extra })
const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 1, messages: 3, chatLimit: 2000 }

function renderView(status: WhatsAppStatusInfo = STATUS, chats: WhatsAppChatInfo[] = [CHAT]) {
  const api = {
    getWhatsAppStatus: vi.fn(async () => status),
    getWhatsAppPreviewReload: vi.fn(async () => ({ state: 'idle' as const, missing: 0, filled: 0, reason: null })),
    markWhatsAppChatRead: vi.fn(async () => {}),
    fetchWhatsAppAvatar: vi.fn(async () => null),
    getWhatsAppPresence: vi.fn(async () => null),
    listWhatsAppChats: vi.fn(async () => chats),
    getWhatsAppMessages: vi.fn(async () => ({ messages: [msg('plain'), msg('fixed', { text: 'neuer Text', edited: true }), msg('gone', { text: '', deleted: true })], hasMore: false })),
  }
  return { api, ...render(<AppProvider apiClient={api as unknown as IApiClient}><WhatsAppView /></AppProvider>) }
}

describe('WhatsAppView edits, deletions and the chat limit', () => {
  beforeEach(() => { resetWhatsAppAvatars() })

  it('marks an edited message and replaces a deleted one with a notice', async () => {
    renderView()
    fireEvent.click(await screen.findByText('Anna'))
    expect(await screen.findByText('neuer Text')).toBeTruthy()
    expect(screen.getAllByText(/^(bearbeitet|edited)$/)).toHaveLength(1)
    expect(screen.getByText(/^(Nachricht gelöscht|Message deleted)$/)).toBeTruthy()
  })

  it('says the number and that new chats are dropped once the limit is reached', async () => {
    renderView({ ...STATUS, chats: 2000 })
    expect(await screen.findByText(/2000/)).toBeTruthy()
    expect(screen.getByText(/(nicht mehr gespeichert|no longer stored)/)).toBeTruthy()
  })

  it('shows no limit notice below the limit', async () => {
    renderView()
    await screen.findByText('Anna')
    expect(screen.queryByText(/(nicht mehr gespeichert|no longer stored)/)).toBeNull()
  })

  it('shows "Nachricht gelöscht" in the chat list when the newest message was deleted', async () => {
    renderView(STATUS, [{ ...CHAT, lastText: '', lastDeleted: true }])
    expect(await screen.findByText(/^(Nachricht gelöscht|Message deleted)$/)).toBeTruthy()
  })

  it('reads the status again when a message update brings a new chat, so the limit notice is not stale', async () => {
    const chats = [CHAT]
    const { api } = renderView({ ...STATUS, chats: 1999 }, chats)
    await screen.findByText('Anna')
    expect(screen.queryByText(/(nicht mehr gespeichert|no longer stored)/)).toBeNull()
    api.getWhatsAppStatus.mockResolvedValue({ ...STATUS, chats: 2000 })
    api.listWhatsAppChats.mockResolvedValue([CHAT, { ...CHAT, id: '4915777@s.whatsapp.net', name: 'Neu' }])
    act(() => dispatchWhatsAppUpdate({ kind: 'message', chatId: '4915777@s.whatsapp.net' }))
    await waitFor(() => expect(screen.getByText(/(nicht mehr gespeichert|no longer stored)/)).toBeTruthy())
  })
})
