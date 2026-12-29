import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AppProvider } from '../../state'
import { WhatsAppView } from './WhatsAppView'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo } from '../../api'

const CHATS: WhatsAppChatInfo[] = [
  { id: '4915111@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 2 },
  { id: '123-1@g.us', name: 'Familie', isGroup: true, lastTs: 1_600_000_000, count: 1 },
  { id: '4915222@s.whatsapp.net', name: '', isGroup: false, lastTs: 0, count: 0 },
]
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessageInfo> = {}): WhatsAppMessageInfo => ({ id, ts, fromMe: false, sender: '4915111@s.whatsapp.net', kind: 'text', text: id, ...extra })

function createApi() {
  return {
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
