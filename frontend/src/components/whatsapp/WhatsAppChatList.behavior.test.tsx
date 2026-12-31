import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppChatList } from './WhatsAppChatList'
import type { IApiClient, WhatsAppChatInfo } from '../../api'

const chat = (id: string, extra: Partial<WhatsAppChatInfo>): WhatsAppChatInfo => ({
  id, name: id, isGroup: false, lastTs: 1, count: 1, unread: 0, pinned: false, lastText: 'hi', lastKind: 'text', lastFromMe: false, ...extra,
})

function setup(chats: WhatsAppChatInfo[], selected: string | null = null) {
  const props = {
    chats, selected, importing: false,
    titleOf: (c: WhatsAppChatInfo) => c.name, previewOf: () => '', dayOf: () => '',
    onOpen: vi.fn(), onMarkRead: vi.fn(), onImport: vi.fn(),
  }
  const api = { fetchWhatsAppAvatar: vi.fn(async () => null) }
  const ui = (p: typeof props) => <AppProvider apiClient={api as unknown as IApiClient}><WhatsAppChatList {...p} /></AppProvider>
  const view = render(ui(props))
  return { props, rerender: (p: typeof props) => view.rerender(ui(p)) }
}

const moreButton = (i = 0) => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-haspopup') === 'menu')[i]!

describe('WhatsAppChatList behavior', () => {
  beforeEach(() => { localStorage.clear() })

  it('keeps the open chat in the Unread filter after it was read', () => {
    const { props, rerender } = setup([chat('Anna', { unread: 2 })], 'Anna')
    fireEvent.click(screen.getByRole('button', { name: /Ungelesen|Unread/ }))
    rerender({ ...props, chats: [chat('Anna', { unread: 0 })] })
    expect(screen.getByText('Anna')).toBeTruthy()
  })

  it('names the filter when filter and search find nothing', () => {
    setup([chat('Anna', { pinned: true })])
    fireEvent.click(screen.getByRole('button', { name: /Favoriten|Favorites/ }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } })
    expect(screen.getByRole('status').textContent).toMatch(/Favoriten|Favorites/)
  })

  it('combines filter and search', () => {
    setup([chat('Anna', { isGroup: true }), chat('Anton', {}), chat('Berta', { isGroup: true })])
    fireEvent.click(screen.getByRole('button', { name: /Gruppen|Groups/ }))
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'an' } })
    expect(screen.getByText('Anna')).toBeTruthy()
    expect(screen.queryByText('Anton')).toBeNull()
    expect(screen.queryByText('Berta')).toBeNull()
  })

  it('opens one menu by keyboard (detail 0), anchored at the row, not at the pointer', () => {
    setup([chat('Anna', { unread: 1 })])
    const row = screen.getByText('Anna').closest('button')!
    row.getBoundingClientRect = () => ({ left: 10, bottom: 77, right: 0, top: 0, width: 0, height: 0, x: 10, y: 0, toJSON: () => ({}) })
    fireEvent.contextMenu(row, { detail: 0, clientX: 0, clientY: 0 })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    const style = (screen.getByRole('menu') as HTMLElement).style
    expect(style.left).toBe('10px')
    expect(style.top).toBe('77px')
  })

  it('gives the focus back to the ... button after Esc', () => {
    setup([chat('Anna', { unread: 1 })])
    const more = moreButton()
    more.focus()
    fireEvent.click(more)
    expect(screen.getByRole('menu')).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(more)
  })

  it('a click on the open ... button closes the menu', () => {
    setup([chat('Anna', { unread: 1 })])
    const more = moreButton()
    fireEvent.click(more)
    fireEvent.mouseDown(more)
    fireEvent.click(more)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('right-click on another chat moves the menu to that chat', () => {
    const { props } = setup([chat('Anna', { unread: 1 }), chat('Berta', { unread: 1 })])
    fireEvent.contextMenu(screen.getByText('Anna'), { detail: 1, clientX: 5, clientY: 5 })
    fireEvent.contextMenu(screen.getByText('Berta'), { detail: 1, clientX: 6, clientY: 6 })
    expect(screen.getAllByRole('menu')).toHaveLength(1)
    const item = screen.getAllByRole('menuitem')[0]!
    fireEvent.click(item.querySelector('button') ?? item)
    expect(props.onMarkRead).toHaveBeenCalledWith('Berta')
  })
})
