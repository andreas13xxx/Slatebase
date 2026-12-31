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
  let clock: number
  const make = (answerTimeoutMs = 60_000) => new PreviewReloader({ chats: store, socket: () => (open ? { fetchMessageHistory: fetchHistory } : null), onUpdate: (id) => updates.push(id), answerTimeoutMs, pauseMs: 0, cooldownMs: 600_000, now: () => clock })

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-reload-'))
    store = new ChatStore(join(root, 'chats'), logger, { mediaDir: join(root, 'media'), avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
    fetchHistory = vi.fn(async () => 'req')
    open = true
    updates = []
    clock = 1_000_000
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
    await reloader.onHistory(new Map([[CHAT, 20]]), new Map([[CHAT, 2]]), true)
    expect(reloader.status(CHAT)).toMatchObject({ state: 'running', filled: 2 })
    expect(fetchHistory).toHaveBeenLastCalledWith(50, expect.objectContaining({ id: 'b' }), 20_000)
    // The next answer brings nothing older than b: the end of what WhatsApp holds.
    await reloader.onHistory(new Map([[CHAT, 20]]), new Map(), true)
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'no_more_history', filled: 2 })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
    expect(updates).toContain(CHAT)
  })

  it('is done with all_filled once nothing is missing, and ignores history of other chats', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20, { kind: 'text' })])
    const reloader = make()
    await reloader.start(CHAT)
    await reloader.onHistory(new Map([[GROUP, 5]]), new Map(), true)
    expect(reloader.status(CHAT).state).toBe('running')
    await store.attachThumb(CHAT, 'a')
    await reloader.onHistory(new Map([[CHAT, 10]]), new Map([[CHAT, 1]]), true)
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

  it('M1: two starts at once ask the phone once and keep one job', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    const reloader = make()
    const [one, two] = await Promise.all([reloader.start(CHAT), reloader.start(CHAT)])
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    expect(one.state).toBe('running')
    expect(two.state).toBe('running')
  })

  it('M2: only the answer to an on-demand request moves a run on, not a normal history sync', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20), msg('c', 30, { kind: 'text' })])
    const reloader = make()
    await reloader.start(CHAT)
    // A normal sync after a login (progress set): the chat is in it, but the run must not change.
    await reloader.onHistory(new Map([[CHAT, 30]]), new Map(), false)
    expect(reloader.status(CHAT)).toMatchObject({ state: 'running', filled: 0 })
    expect(fetchHistory).toHaveBeenCalledTimes(1)
  })

  it('M3: one run per account, and a chat rests after a run until the cooldown is over', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    await store.addMessages(GROUP, [msg('g', 10, { sender: 'p1@s.whatsapp.net' }), msg('h', 20, { sender: 'p1@s.whatsapp.net' })])
    const reloader = make()
    await reloader.start(CHAT)
    expect(await reloader.start(GROUP)).toMatchObject({ state: 'done', reason: 'busy' })
    expect(reloader.status(GROUP).state).toBe('idle')
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    // The run ends (nothing older answered): the chat rests, the other chat may go.
    await reloader.onHistory(new Map([[CHAT, 20]]), new Map(), true)
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'no_more_history' })
    expect(await reloader.start(CHAT)).toMatchObject({ state: 'done', reason: 'cooldown', detail: '10' })
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    clock += 600_000
    expect(await reloader.start(CHAT)).toMatchObject({ state: 'running' })
    expect(fetchHistory).toHaveBeenCalledTimes(2)
  })

  it('M3: waits before a follow-up request', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20), msg('c', 30), msg('d', 40, { kind: 'text' })])
    const slow = new PreviewReloader({ chats: store, socket: () => ({ fetchMessageHistory: fetchHistory }), pauseMs: 40, answerTimeoutMs: 60_000 })
    await slow.start(CHAT)
    await store.attachThumb(CHAT, 'c')
    const before = Date.now()
    await slow.onHistory(new Map([[CHAT, 30]]), new Map([[CHAT, 1]]), true)
    expect(Date.now() - before).toBeGreaterThanOrEqual(35)
    expect(fetchHistory).toHaveBeenCalledTimes(2)
  })

  it('S1: a link that ends while an answer is worked on gets no new request', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20), msg('c', 30), msg('d', 40, { kind: 'text' })])
    const reloader = make()
    await reloader.start(CHAT)
    await store.attachThumb(CHAT, 'c')
    const pending = reloader.onHistory(new Map([[CHAT, 30]]), new Map(), true)
    reloader.abortAll()
    await pending
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'not_connected' })
    expect(fetchHistory).toHaveBeenCalledTimes(1)
    // No second end report.
    expect(updates).toEqual([])
  })

  it('S2/S4: filled counts what was stored, and a run that filled nothing reports no change', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    const reloader = make()
    await reloader.start(CHAT)
    await reloader.onHistory(new Map([[CHAT, 20]]), new Map(), true)
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', filled: 0 })
    expect(updates).toEqual([])
  })

  it('ends a running reload when the link closes', async () => {
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    const reloader = make()
    await reloader.start(CHAT)
    reloader.abortAll()
    expect(reloader.status(CHAT)).toMatchObject({ state: 'done', reason: 'not_connected' })
  })
})
