import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { WhatsAppNotConnectedError } from './errors.js'
import { PreviewReloader, type HistorySocket } from './preview-reload.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915111@s.whatsapp.net'
const GROUP = '120363@g.us'
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'video', text: '', ...extra })

describe('PreviewReloader', () => {
  let root: string
  let store: ChatStore
  let fetchHistory: ReturnType<typeof vi.fn<HistorySocket['fetchMessageHistory']>>
  let open: boolean
  let updates: string[]
  const make = (answerTimeoutMs = 60_000) => new PreviewReloader({ chats: store, socket: () => (open ? { fetchMessageHistory: fetchHistory } : null), onUpdate: (id) => updates.push(id), answerTimeoutMs })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-reload-'))
    store = new ChatStore(join(root, 'chats'), logger, { mediaDir: join(root, 'media'), avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
    fetchHistory = vi.fn(async () => 'req')
    open = true
    updates = []
  })
  afterEach(async () => { await store.flush(); await rm(root, { recursive: true, force: true }) })

  it('attachThumb flags a stored message, survives a reload of the file and refuses an unknown one', async () => {
    await store.addMessages(CHAT, [msg('a', 10)])
    expect(await store.attachThumb(CHAT, 'a')).toBe(true)
    expect(await store.attachThumb(CHAT, 'nope')).toBe(false)
    await store.flush()
    const again = new ChatStore(join(root, 'chats'), logger, { mediaDir: join(root, 'media'), avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
    expect((await again.getMessages(CHAT, 10)).messages).toEqual([expect.objectContaining({ id: 'a', thumb: true })])
    expect(await again.counts()).toMatchObject({ messages: 1 })
  })

  it('refuses without an open link, and ends at once when nothing lacks a preview', async () => {
    await store.addMessages(CHAT, [msg('a', 10, { thumb: true }), msg('t', 11, { kind: 'text' })])
    open = false
    await expect(make().start(CHAT)).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
    open = true
    expect(await make().start(CHAT)).toMatchObject({ state: 'done', reason: 'none_missing' })
    expect(fetchHistory).not.toHaveBeenCalled()
  })

  it('asks for what is older than the message after the newest gap, with the key WhatsApp knows', async () => {
    await store.addMessages(GROUP, [msg('a', 10, { sender: 'p1@s.whatsapp.net' }), msg('b', 20, { kind: 'image', sender: 'p2@s.whatsapp.net', origin: { sender: 'p2@lid' } }), msg('c', 30, { kind: 'text' })])
    const status = await make().start(GROUP)
    expect(status).toMatchObject({ state: 'running', missing: 2 })
    expect(fetchHistory).toHaveBeenCalledWith(50, { remoteJid: GROUP, id: 'c', fromMe: false, participant: CHAT }, 30_000)
  })

  it('fills in, goes further back while previews are missing, and says when WhatsApp has no more', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20), msg('c', 30), msg('d', 40, { kind: 'text' })])
    const reloader = make()
    await reloader.start(CHAT)
    expect(fetchHistory).toHaveBeenLastCalledWith(50, expect.objectContaining({ id: 'd' }), 40_000)
    // The phone answers with c and b (previews now stored); a is still missing.
    await store.attachThumb(CHAT, 'c')
    await store.attachThumb(CHAT, 'b')
    await reloader.onHistory(new Map([[CHAT, 20]]))
    expect(reloader.status(CHAT)).toMatchObject({ state: 'running', filled: 2 })
    expect(fetchHistory).toHaveBeenLastCalledWith(50, expect.objectContaining({ id: 'b' }), 20_000)
    // The next answer brings nothing older than b: the end of what WhatsApp holds.
    await reloader.onHistory(new Map([[CHAT, 20]]))
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'no_more_history', filled: 2 })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
    expect(updates).toContain(CHAT)
  })

  it('is done with all_filled once nothing is missing, and ignores history of other chats', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20, { kind: 'text' })])
    const reloader = make()
    await reloader.start(CHAT)
    await reloader.onHistory(new Map([[GROUP, 5]]))
    expect(reloader.status(CHAT).state).toBe('running')
    await store.attachThumb(CHAT, 'a')
    await reloader.onHistory(new Map([[CHAT, 10]]))
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'all_filled', filled: 1 })
  })

  it('names the reason when the phone does not answer, and when the request cannot be sent', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    const silent = make(20)
    await silent.start(CHAT)
    await vi.waitFor(() => expect(silent.status(CHAT)).toMatchObject({ state: 'done', reason: 'phone_silent' }))
    fetchHistory.mockRejectedValueOnce(new Error('Not authenticated'))
    expect(await make().start(CHAT)).toMatchObject({ state: 'done', reason: 'request_failed', detail: 'Not authenticated' })
  })

  it('ends a running reload when the link closes', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    const reloader = make()
    await reloader.start(CHAT)
    reloader.abortAll()
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'not_connected' })
  })
})
