import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AppProvider } from '../../state'
import { dispatchWhatsAppUpdate } from '../../state/whatsappBridge'
import { WhatsAppView } from './WhatsAppView'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient, WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppStatusInfo } from '../../api'

const CHATS: WhatsAppChatInfo[] = [
  { id: '4915111@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 1_700_000_000, count: 2, unread: 3, pinned: false, lastText: 'Bis morgen', lastKind: 'text', lastFromMe: false },
  { id: '123-1@g.us', name: 'Familie', isGroup: true, lastTs: 1_600_000_000, count: 1, unread: 0, pinned: true, lastText: '', lastKind: 'image', lastFromMe: true },
  { id: '4915222@s.whatsapp.net', name: '', isGroup: false, lastTs: 0, count: 0, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false },
]
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessageInfo> = {}): WhatsAppMessageInfo => ({ id, ts, fromMe: false, sender: '4915111@s.whatsapp.net', kind: 'text', text: id, ...extra })

const STATUS: WhatsAppStatusInfo = { state: 'open', qr: null, linked: true, account: '4915', lastError: null, historyProgress: null, chats: 3, messages: 4, chatLimit: 2000 }

function createApi() {
  return {
    getWhatsAppStatus: vi.fn(async () => STATUS),
    getWhatsAppPreviewReload: vi.fn(async () => ({ state: 'idle' as const, missing: 0, filled: 0, reason: null })),
    markWhatsAppChatRead: vi.fn(async () => {}),
    sendWhatsAppMessage: vi.fn(async () => {}),
    sendWhatsAppFile: vi.fn(async () => {}),
    loadWhatsAppMedia: vi.fn(async () => ({ mime: 'image/jpeg', size: 4 })),
    fetchWhatsAppAvatar: vi.fn(async (chatId: string): Promise<Blob | null> => (chatId.startsWith('4915111') ? new Blob(['x'], { type: 'image/jpeg' }) : null)),
    getWhatsAppPresence: vi.fn(async () => null),
    importWhatsApp: vi.fn(async () => ({ chats: 1, messages: 5, files: 2 })),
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

/** The real file input is hidden behind the "+" button, so it is found by type. */
async function fileInputOf(container: HTMLElement): Promise<HTMLInputElement> {
  await waitFor(() => expect(container.querySelector('input[type="file"]')).not.toBeNull())
  return container.querySelector('input[type="file"]') as HTMLInputElement
}

/** Opens the menu of the n-th message and returns the item with this name. */
async function menuItem(n: number, name: RegExp): Promise<HTMLElement> {
  fireEvent.click((await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))[n]!)
  return within(await screen.findByRole('menu')).getByRole('button', { name })
}

describe('WhatsAppView', () => {
  beforeEach(() => { resetWhatsAppAvatars() })
  it('lists pinned chats with a pin, a one-line preview and an avatar or the initial', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:avatar')
    URL.revokeObjectURL = vi.fn()
    const api = createApi()
    const { container } = renderView(api)
    expect(await screen.findByText('Bis morgen')).toBeTruthy()
    // An own medium without a caption is named by its kind, with "Du:" in front.
    expect(screen.getByText(/^(Du|You): \[(Bild|Image)\]$/)).toBeTruthy()
    expect(screen.getAllByRole('img', { name: /Angepinnt|Pinned/ })).toHaveLength(1)
    await waitFor(() => expect(container.querySelectorAll('img.whatsapp-avatar__img').length).toBeGreaterThan(0))
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledWith('4915111@s.whatsapp.net')
    // A chat without a picture shows its initial.
    expect(container.textContent).toContain('F')
  })

  it('opens the file picker with the plus button', async () => {
    const api = createApi()
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const input = await fileInputOf(container)
    await waitFor(() => expect(input.disabled).toBe(false))
    const click = vi.spyOn(input, 'click')
    fireEvent.click(screen.getByRole('button', { name: /Datei anhängen|Attach a file/ }))
    expect(click).toHaveBeenCalled()
  })

  it('inserts an emoji at the cursor and closes the panel with Escape', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Anna'))
    const box = (await screen.findByLabelText(/Nachricht schreiben|Write a message/)) as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    fireEvent.change(box, { target: { value: 'ab' } })
    box.setSelectionRange(1, 1)
    fireEvent.click(screen.getByRole('button', { name: /Emoji einfügen|Insert emoji/ }))
    fireEvent.click(screen.getByRole('button', { name: '😀' }))
    expect(box.value).toBe('a😀b')
    expect(screen.getByRole('group', { name: /^Emojis$/ })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('group', { name: /^Emojis$/ })).toBeNull()
  })

  it('imports the open chat into the vault and reports the result', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    fireEvent.click(await screen.findByRole('button', { name: /In den Vault importieren|Import into the vault/ }))
    await waitFor(() => expect(api.importWhatsApp).toHaveBeenCalledWith('4915111@s.whatsapp.net', undefined))
    expect((await screen.findByText(/5 Nachrichten|5 messages/))).toBeTruthy()
  })

  it('imports a single message', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    fireEvent.click(await menuItem(0, /^(Importieren|Import)$/))
    await waitFor(() => expect(api.importWhatsApp).toHaveBeenCalledWith('4915111@s.whatsapp.net', ['m1']))
    expect(await screen.findByText(/5 Nachrichten|5 messages/)).toBeTruthy()
  })

  it('shows previews of the stored images and videos and jumps to the message', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:thumb')
    URL.revokeObjectURL = vi.fn()
    const api = createApi()
    api.getWhatsAppMessages.mockResolvedValue({ messages: [msg('i1', 1_700_000_000, { kind: 'image', text: '', media: { file: 'i1.png', mime: 'image/png', size: 1 } }), msg('t1', 1_700_000_100)], hasMore: false })
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('t1')
    fireEvent.click(screen.getByRole('button', { name: /^(Medien|Media)$/ }))
    const thumbs = await screen.findAllByRole('button', { name: /Im Chat zeigen|Show in chat/ })
    expect(thumbs).toHaveLength(1)
    const target = container.querySelector('[data-message-id="i1"]') as HTMLElement
    fireEvent.click(thumbs[0]!)
    expect(target.classList.contains('whatsapp-message--flash')).toBe(true)
  })

  it('says so when a chat has no previews', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    fireEvent.click(screen.getByRole('button', { name: /^(Medien|Media)$/ }))
    expect(screen.getByText(/keine Bilder oder Videos|no images or videos/)).toBeTruthy()
  })

  it('says why an import failed', async () => {
    const api = createApi()
    api.importWhatsApp.mockRejectedValueOnce(new Error('Wähle zuerst einen eigenen Vault als Ziel.'))
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    fireEvent.click(await screen.findByRole('button', { name: /In den Vault importieren|Import into the vault/ }))
    expect((await screen.findAllByRole('alert')).map((a) => a.textContent).join(' ')).toContain('Wähle zuerst')
  })

  it('fetches the newest phone-only videos too, apart from the pictures', async () => {
    const api = createApi()
    const videos = Array.from({ length: 10 }, (_, i) => msg(`v${i}`, 1_600_000_000 + i, { kind: 'video', text: '', mediaLoadable: true }))
    api.getWhatsAppMessages.mockResolvedValue({ messages: [msg('p1', 1_599_999_999, { kind: 'image', text: '', mediaLoadable: true }), ...videos], hasMore: false })
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await waitFor(() => expect(api.loadWhatsAppMedia).toHaveBeenCalledTimes(9))
    expect(api.loadWhatsAppMedia).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'p1')
    expect(api.loadWhatsAppMedia).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'v9')
    expect(api.loadWhatsAppMedia).not.toHaveBeenCalledWith('4915111@s.whatsapp.net', 'v1')
  })

  it('fetches the newest phone-only images of a chat by itself, once', async () => {
    const api = createApi()
    api.getWhatsAppMessages.mockResolvedValue({ messages: [msg('p1', 1_600_000_000, { kind: 'image', text: '', mediaLoadable: true }), msg('p2', 1_600_000_100, { kind: 'document', text: '', mediaLoadable: true })], hasMore: false })
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await waitFor(() => expect(api.loadWhatsAppMedia).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'p1'))
    // Only images, stickers and videos: the document keeps its button.
    expect(api.loadWhatsAppMedia).not.toHaveBeenCalledWith('4915111@s.whatsapp.net', 'p2')
    expect(api.loadWhatsAppMedia).toHaveBeenCalledTimes(1)
  })

  it('lists the chats, falls back to the number for an unnamed one, and filters', async () => {
    renderView(createApi())
    expect(await screen.findByText('Anna')).toBeTruthy()
    expect(screen.getByText('Familie')).toBeTruthy()
    expect(screen.getByText('+49 15222')).toBeTruthy()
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
    expect(within(screen.getByRole('region', { name: 'Anna' })).getByText(/\[(Bild|Image)\]/)).toBeTruthy()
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
    await waitFor(() => expect(api.sendWhatsAppMessage).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'Hallo Anna', undefined))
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

  it('does not put older messages of a chat into the chat opened meanwhile', async () => {
    const api = createApi()
    let release: (page: { messages: WhatsAppMessageInfo[]; hasMore: boolean }) => void = () => {}
    const base = api.getWhatsAppMessages.getMockImplementation()!
    api.getWhatsAppMessages.mockImplementation(async (chatId, limit, before) => {
      if (before !== undefined) return new Promise((resolve) => { release = resolve })
      return base(chatId, limit, before)
    })
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    fireEvent.click(screen.getByRole('button', { name: /Ältere Nachrichten|older messages/i }))
    fireEvent.click(screen.getByText('Familie'))
    await screen.findByText('g1')
    await act(async () => { release({ messages: [msg('old', 1_699_000_000)], hasMore: false }) })
    expect(screen.queryByText('old')).toBeNull()
  })

  it('does not call a sent message failed when only the refresh afterwards fails', async () => {
    const api = createApi()
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const box = (await screen.findByLabelText(/Nachricht schreiben|Write a message/)) as HTMLTextAreaElement
    await waitFor(() => expect(box.disabled).toBe(false))
    const base = api.getWhatsAppMessages.getMockImplementation()!
    api.getWhatsAppMessages.mockImplementation(async (chatId, limit, before) => {
      if (api.sendWhatsAppMessage.mock.calls.length > 0) throw new Error('Netz weg')
      return base(chatId, limit, before)
    })
    fireEvent.change(box, { target: { value: 'hallo' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Senden|Send)$/ }))
    await waitFor(() => expect(api.sendWhatsAppMessage).toHaveBeenCalled())
    await waitFor(() => expect(screen.getAllByRole('alert').map((a) => a.textContent).join(' ')).toContain('Netz weg'))
    // The compose field (where a send error shows) stays free of it: the message went out.
    expect(container.querySelector('.whatsapp-compose__hint[role="alert"]')).toBeNull()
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
    expect(within(screen.getByRole('region', { name: 'Anna' })).queryByText(/\[(Bild|Image)\]/)).toBeNull()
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

  it('answers a message: shows what is answered, sends its id, then forgets it', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    await waitFor(() => expect(api.getWhatsAppStatus).toHaveBeenCalled())
    fireEvent.click(await menuItem(0, /^(Antworten|Reply)$/))
    expect(screen.getByText(/Antwort auf: m1|Replying to: m1/)).toBeTruthy()
    const box = screen.getByLabelText(/Nachricht schreiben|Write a message/) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Ja' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Senden|Send)$/ }))
    await waitFor(() => expect(api.sendWhatsAppMessage).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'Ja', 'm1'))
    await waitFor(() => expect(screen.queryByText(/Antwort auf|Replying to/)).toBeNull())
  })

  it('can drop a reply before sending', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    await waitFor(() => expect(api.getWhatsAppStatus).toHaveBeenCalled())
    fireEvent.click(await menuItem(0, /^(Antworten|Reply)$/))
    fireEvent.click(screen.getByRole('button', { name: /Antwort abbrechen|Cancel reply/ }))
    expect(screen.queryByText(/Antwort auf|Replying to/)).toBeNull()
  })

  it('sends a file with the text as caption and clears the attachment', async () => {
    const api = createApi()
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    const input = await fileInputOf(container)
    await waitFor(() => expect(input.disabled).toBe(false))
    const file = new File(['abc'], 'Foto.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByText(/Anhang: Foto.png|Attachment: Foto.png/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/Nachricht schreiben|Write a message/), { target: { value: 'Urlaub' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Senden|Send)$/ }))
    await waitFor(() => expect(api.sendWhatsAppFile).toHaveBeenCalledWith('4915111@s.whatsapp.net', file, 'Urlaub', undefined))
    await waitFor(() => expect(screen.queryByText(/Anhang: Foto.png|Attachment: Foto.png/)).toBeNull())
    expect(api.sendWhatsAppMessage).not.toHaveBeenCalled()
  })

  it('refuses a file over the limit before anything is sent', async () => {
    const api = createApi()
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const input = await fileInputOf(container)
    await waitFor(() => expect(input.disabled).toBe(false))
    const big = new File(['x'], 'gross.bin')
    Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 })
    fireEvent.change(input, { target: { files: [big] } })
    expect((await screen.findByRole('alert')).textContent).toMatch(/25 MB/)
    expect(screen.queryByText(/Anhang:|Attachment:/)).toBeNull()
  })

  it('fetches the medium of an old message on request and shows it', async () => {
    const api = createApi()
    api.getWhatsAppMessages.mockResolvedValueOnce({ messages: [msg('old', 1_600_000_000, { kind: 'audio', text: '', mediaLoadable: true })], hasMore: false })
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const button = await screen.findByRole('button', { name: /Medium laden|Load medium/ })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(api.loadWhatsAppMedia).toHaveBeenCalledWith('4915111@s.whatsapp.net', 'old'))
    expect(await screen.findByRole('img', { name: 'old' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Medium laden|Load medium/ })).toBeNull()
  })

  it('says why an old medium could not be fetched', async () => {
    const api = createApi()
    api.getWhatsAppMessages.mockResolvedValueOnce({ messages: [msg('old', 1_600_000_000, { kind: 'audio', text: '', mediaLoadable: true })], hasMore: false })
    api.loadWhatsAppMedia.mockRejectedValueOnce(new Error('Das Medium ist nicht mehr abrufbar'))
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    const button = await screen.findByRole('button', { name: /Medium laden|Load medium/ })
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    expect((await screen.findByRole('alert')).textContent).toContain('nicht mehr abrufbar')
    expect(screen.getByRole('button', { name: /Medium laden|Load medium/ })).toBeTruthy()
  })

  it('reloads previews with a button and shows the reason when WhatsApp has no more history', async () => {
    const api = Object.assign(createApi(), {
      reloadWhatsAppPreviews: vi.fn(async () => ({ state: 'done' as const, missing: 3, filled: 1, reason: 'no_more_history' as const })),
    })
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    fireEvent.click(await screen.findByRole('button', { name: /Vorschauen nachladen|Reload previews/ }))
    expect(await screen.findByText(/keinen Verlauf mehr|no more history/)).toBeTruthy()
    expect(api.reloadWhatsAppPreviews).toHaveBeenCalledWith('4915111@s.whatsapp.net')
    // The previews filled meanwhile are read again.
    await waitFor(() => expect(api.getWhatsAppMessages).toHaveBeenCalledWith('4915111@s.whatsapp.net', 200, undefined))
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

  it('has one menu button per message instead of separate action buttons', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    expect(screen.getAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ })).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /^(Importieren|Import)$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^(Antworten|Reply)$/ })).toBeNull()
  })

  it('opens the message menu, moves with the arrow keys and closes with Escape, back on the button', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    const button = (await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))[0]!
    fireEvent.click(button)
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').length).toBeGreaterThanOrEqual(2)
    fireEvent.keyDown(document, { key: 'ArrowDown' })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('runs the focused menu item with Enter', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    await waitFor(() => expect(api.getWhatsAppStatus).toHaveBeenCalled())
    fireEvent.click((await screen.findAllByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))[0]!)
    await screen.findByRole('menu')
    await waitFor(() => expect(within(screen.getByRole('menu')).getByRole('button', { name: /^(Antworten|Reply)$/ }).getAttribute('data-focused')).toBe('true'))
    fireEvent.keyDown(document, { key: 'Enter' })
    expect(screen.getByText(/Antwort auf: m1|Replying to: m1/)).toBeTruthy()
  })

  it('shows an avatar only on the last incoming message of a run in a group', async () => {
    const api = createApi()
    api.getWhatsAppMessages.mockImplementation(async () => ({
      messages: [msg('a1', 1_600_000_000, { sender: '1@s.whatsapp.net', senderName: 'Bob' }), msg('a2', 1_600_000_010, { sender: '1@s.whatsapp.net', senderName: 'Bob' }), msg('a3', 1_600_000_020, { sender: '2@s.whatsapp.net', senderName: 'Cy' })],
      hasMore: false,
    }))
    const { container } = renderView(api)
    fireEvent.click(await screen.findByText('Familie'))
    await screen.findByText('a1')
    const rows = container.querySelectorAll('.whatsapp-message-row')
    expect(rows[0]!.querySelector('.whatsapp-message-row__spacer')).not.toBeNull()
    expect(rows[1]!.querySelector('.whatsapp-avatar')).not.toBeNull()
    expect(rows[2]!.querySelector('.whatsapp-avatar')).not.toBeNull()
    // These senders are no stored chats: no picture is asked for.
    expect(api.fetchWhatsAppAvatar).not.toHaveBeenCalledWith('1@s.whatsapp.net')
  })

  it('has no avatar column in a one-to-one chat', async () => {
    const { container } = renderView(createApi())
    fireEvent.click(await screen.findByText('Anna'))
    await screen.findByText('m1')
    expect(container.querySelectorAll('.whatsapp-message-row .whatsapp-avatar, .whatsapp-message-row__spacer')).toHaveLength(0)
  })
})
