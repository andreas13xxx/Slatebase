import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppChatList } from './WhatsAppChatList'
import { WHATSAPP_FILTER_STORAGE_KEY } from './whatsappChatFilter'
import type { IApiClient, WhatsAppChatInfo } from '../../api'

const chat = (id: string, extra: Partial<WhatsAppChatInfo>): WhatsAppChatInfo => ({
  id, name: id, isGroup: false, lastTs: 1, count: 1, unread: 0, pinned: false, lastText: 'hi', lastKind: 'text', lastFromMe: false, ...extra,
})
const CHATS = [chat('Anna', { unread: 2 }), chat('Familie', { isGroup: true, pinned: true })]

function setup(chats = CHATS) {
  const props = {
    chats, selected: null, importing: false,
    titleOf: (c: WhatsAppChatInfo) => c.name, previewOf: () => '', dayOf: () => '',
    onOpen: vi.fn(), onMarkRead: vi.fn(), onImport: vi.fn(),
  }
  const api = { fetchWhatsAppAvatar: vi.fn(async () => null) }
  render(<AppProvider apiClient={api as unknown as IApiClient}><WhatsAppChatList {...props} /></AppProvider>)
  return props
}

describe('WhatsAppChatList', () => {
  beforeEach(() => { localStorage.clear() })

  it('opens a menu with the ... button and runs mark-read; Esc closes', () => {
    const p = setup()
    const more = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-haspopup') === 'menu')[0]!
    fireEvent.click(more)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(more)
    const first = screen.getAllByRole('menuitem')[0]!
    fireEvent.click(first.querySelector('button') ?? first)
    expect(p.onMarkRead).toHaveBeenCalledWith('Anna')
  })

  it('disables mark-read for a chat without unread messages and imports on request', () => {
    const p = setup()
    fireEvent.contextMenu(screen.getByText('Familie'))
    const items = screen.getAllByRole('menuitem')
    expect(items[0]!.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(items[1]!.querySelector('button') ?? items[1]!)
    expect(p.onImport).toHaveBeenCalledWith('Familie')
  })

  it('filters and shows the reason when nothing matches; the choice is remembered', () => {
    setup([chat('Anna', {})])
    fireEvent.click(screen.getByRole('button', { name: /Ungelesen|Unread/ }))
    expect(screen.getByText(/Keine ungelesenen Chats|No unread chats/)).toBeTruthy()
    expect(localStorage.getItem(WHATSAPP_FILTER_STORAGE_KEY)).toBe('unread')
  })

  it('starts with the remembered filter', () => {
    localStorage.setItem(WHATSAPP_FILTER_STORAGE_KEY, 'groups')
    setup()
    expect(screen.queryByText('Anna')).toBeNull()
    expect(screen.getByText('Familie')).toBeTruthy()
  })
})
