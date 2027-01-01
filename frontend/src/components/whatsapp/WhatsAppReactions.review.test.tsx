import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import { WhatsAppMessageMenu } from './WhatsAppMessageMenu'
import { WhatsAppReactions } from './WhatsAppReactions'
import { resetWhatsAppAvatars } from './avatar-cache'
import { groupReactions } from './reactions'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppStatusInfo } from '../../api'

describe('reaction chips', () => {
  it('give each chip a readable name in the text, not only in a title', () => {
    render(<WhatsAppReactions reactions={[{ sender: 'a', emoji: '👍', ts: 1 }]} nameOf={() => 'Anna'} />)
    expect(screen.getByRole('listitem').textContent).toContain('Anna')
  })

  it('counts a heart with and without the variation selector as one chip', () => {
    const chips = groupReactions([{ sender: 'a', emoji: '❤', ts: 1 }, { sender: 'b', emoji: '❤\uFE0F', ts: 2 }])
    expect(chips).toHaveLength(1)
    expect(chips[0]?.count).toBe(2)
  })
})

describe('keyboard in the message menu', () => {
  function open() {
    const onReact = vi.fn()
    render(<WhatsAppMessageMenu canSend importing={false} mediaLoadable={false} loadingMedia={false} onAction={() => {}} onReact={onReact} />)
    fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
    return onReact
  }

  it('has one tab stop in the bar and moves with the arrow keys', async () => {
    open()
    await screen.findByRole('menu')
    const first = screen.getByRole('button', { name: '👍' })
    expect(first.tabIndex).toBe(0)
    expect(screen.getByRole('button', { name: /^❤/ }).tabIndex).toBe(-1)
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^❤/ }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^(Mehr|More)/ }))
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(document.activeElement).toBe(first)
  })

  it('goes from the first entry up into the bar and back down with the arrow keys', async () => {
    open()
    await screen.findByRole('menu')
    fireEvent.keyDown(document, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '👍' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(document.body)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

const ANNA = '4915111@s.whatsapp.net'
const CHATS: WhatsAppChatInfo[] = [{ id: ANNA, name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 1, unread: 0, pinned: false, lastText: 'hi', lastKind: 'text', lastFromMe: false }]
const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 1, messages: 1, chatLimit: 2000 }
const message: WhatsAppMessageInfo = { id: 'm1', ts: 1_700_000_000, fromMe: false, sender: ANNA, kind: 'text', text: 'hi' }

describe('reacting in the view', () => {
  beforeEach(() => { resetWhatsAppAvatars() })

  function setup(react: () => Promise<void>) {
    const api = {
      getWhatsAppStatus: vi.fn(async () => STATUS),
      getWhatsAppPreviewReload: vi.fn(async () => ({ state: 'idle' as const, missing: 0, filled: 0, reason: null })),
      markWhatsAppChatRead: vi.fn(async () => {}),
      fetchWhatsAppAvatar: vi.fn(async () => null),
      getWhatsAppPresence: vi.fn(async () => null),
      listWhatsAppChats: vi.fn(async () => CHATS),
      getWhatsAppMessages: vi.fn(async () => ({ messages: [message], hasMore: false })),
      reactToWhatsAppMessage: vi.fn(react),
    }
    render(<AppProvider apiClient={api as unknown as IApiClient}><WhatsAppView /></AppProvider>)
    return api
  }

  async function react(emoji: string) {
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('hi')
    fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: emoji }))
  }

  it('shows a failure at the message, not in the compose field, and ignores a second tap while one is on its way', async () => {
    let release: () => void = () => {}
    const api = setup(() => new Promise<void>((_resolve, reject) => { release = () => reject(new Error('Zu viele Reaktionen: höchstens 10 pro Minute.')) }))
    await react('😂')
    fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: /^❤/ }))
    expect(api.reactToWhatsAppMessage).toHaveBeenCalledTimes(1)
    release()
    const alert = await screen.findByRole('alert')
    await waitFor(() => expect(alert.textContent).toContain('höchstens 10 pro Minute'))
    expect(alert.className).toContain('whatsapp-reaction-error')
  })
})
