import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppStatusInfo } from '../../api'

const ANNA = '4915111@s.whatsapp.net'
const CHATS: WhatsAppChatInfo[] = [
  { id: ANNA, name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 1, unread: 0, pinned: false, lastText: 'hi', lastKind: 'text', lastFromMe: false },
]
const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 1, messages: 1, chatLimit: 2000 }
const message: WhatsAppMessageInfo = { id: 'm1', ts: 1_700_000_000, fromMe: false, sender: ANNA, kind: 'text', text: 'hi', reactions: [{ sender: ANNA, emoji: '👍', ts: 1_700_000_050 }] }

function setup(status: WhatsAppStatusInfo = STATUS, react: () => Promise<void> = async () => {}) {
  const api = {
    getWhatsAppStatus: vi.fn(async () => status),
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

async function openMenu() {
  fireEvent.click(await screen.findByText('Anna'))
  await screen.findByText('hi')
  fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
  await screen.findByRole('menu')
  return screen
}

describe('WhatsAppView reactions', () => {
  beforeEach(() => { resetWhatsAppAvatars() })

  it('shows the chips under the bubble with the name of the reactor', async () => {
    setup()
    fireEvent.click(await screen.findByText('Anna'))
    const chip = (await screen.findByText('👍')).closest('li')!
    expect(chip.getAttribute('title')).toBe('Anna')
  })

  it('reacts from the menu, then shows the own reaction; the same emoji again takes it back', async () => {
    const api = setup()
    fireEvent.click((await openMenu()).getByRole('button', { name: '❤️' }))
    await waitFor(() => expect(api.reactToWhatsAppMessage).toHaveBeenCalledWith(ANNA, 'm1', '❤️'))
    await waitFor(() => expect(document.querySelector('.whatsapp-reaction--mine')?.textContent).toContain('❤'))
    fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: '❤️' }))
    await waitFor(() => expect(api.reactToWhatsAppMessage).toHaveBeenLastCalledWith(ANNA, 'm1', ''))
    await waitFor(() => expect(document.querySelector('.whatsapp-reaction--mine')).toBeNull())
  })

  it('disables the bar with the reason while the phone is not connected', async () => {
    setup({ ...STATUS, state: 'closed' })
    const menu = await openMenu()
    await waitFor(() => expect((menu.getByRole('button', { name: '👍' }) as HTMLButtonElement).disabled).toBe(true))
    expect(menu.getByText(/nur, solange das Telefon verbunden ist|only react while the phone is connected/)).toBeTruthy()
  })

  it('shows the reason when sending the reaction fails', async () => {
    setup(STATUS, async () => { throw new Error('Zu viele Reaktionen in kurzer Zeit.') })
    fireEvent.click((await openMenu()).getByRole('button', { name: '😂' }))
    expect(await screen.findByText(/Zu viele Reaktionen/)).toBeTruthy()
  })
})
