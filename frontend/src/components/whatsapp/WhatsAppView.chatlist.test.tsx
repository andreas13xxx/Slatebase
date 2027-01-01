import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import type { IApiClient, WhatsAppChatInfo, WhatsAppStatusInfo } from '../../api'

const ANNA = '4915111@s.whatsapp.net'
const CHATS: WhatsAppChatInfo[] = [
  { id: ANNA, name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 2, unread: 3, pinned: false, lastText: 'Bis morgen', lastKind: 'text', lastFromMe: false },
]
const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 1, messages: 2, chatLimit: 2000 }

function setup(over: Record<string, unknown> = {}) {
  const api = {
    getWhatsAppStatus: vi.fn(async () => STATUS),
    listWhatsAppChats: vi.fn(async () => CHATS),
    getWhatsAppMessages: vi.fn(async () => ({ messages: [], hasMore: false })),
    markWhatsAppChatRead: vi.fn(async () => {}),
    importWhatsApp: vi.fn(async () => ({ chats: 1, messages: 5, files: 2 })),
    fetchWhatsAppAvatar: vi.fn(async () => null),
    ...over,
  }
  render(<AppProvider apiClient={api as unknown as IApiClient}><WhatsAppView /></AppProvider>)
  return api
}

const menuAction = async (index: number) => {
  fireEvent.contextMenu(await screen.findByText('Anna'), { detail: 1, clientX: 5, clientY: 5 })
  const item = screen.getAllByRole('menuitem')[index]!
  fireEvent.click(item.querySelector('button') ?? item)
}

describe('WhatsAppView chat list menu', () => {
  it('restores the unread badge and shows the reason when marking read fails', async () => {
    const api = setup({ markWhatsAppChatRead: vi.fn(async () => { throw new Error('Server weg') }) })
    await menuAction(0)
    await waitFor(() => expect(screen.getByText(/Server weg/)).toBeTruthy())
    expect(screen.getByLabelText(/3/).textContent).toBe('3')
    expect(api.markWhatsAppChatRead).toHaveBeenCalledWith(ANNA)
  })

  it('imports from the menu without opening the chat or marking it read', async () => {
    const api = setup()
    await menuAction(1)
    await waitFor(() => expect(api.importWhatsApp).toHaveBeenCalledWith(ANNA, undefined))
    expect(api.markWhatsAppChatRead).not.toHaveBeenCalled()
    expect(api.getWhatsAppMessages).not.toHaveBeenCalled()
  })
})
