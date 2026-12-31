import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const mine = (id: string, ts: number, status?: WhatsAppMessage['status']): WhatsAppMessage => ({ id, ts, fromMe: true, sender: 'me', kind: 'text', text: id, ...(status ? { status } : {}) })

describe('ChatStore delivery states', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-status-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
  const state = async (store: ChatStore, id = 'a') => (await store.getMessages(CHAT, 50)).messages.find((m) => m.id === id)

  it('moves a state up, never back, and survives a restart', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'pending'), mine('b', 11)])
    expect(await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'sent' } }, { id: 'b', change: { s: 'delivered' } }])).toBe(true)
    expect(await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'read' } }])).toBe(true)
    expect(await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'delivered' } }, { id: 'a', change: { s: 'read' } }])).toBe(false)
    const reload = new ChatStore(dir, logger)
    expect((await state(reload))?.status).toBe('read')
    expect((await state(reload, 'b'))?.status).toBe('delivered')
  })

  it('writes one patch line per changed message and nothing for an unknown or unchanged one', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'sent')])
    expect(await store.setStatuses(CHAT, [{ id: 'zzz', change: { s: 'read' } }, { id: 'a', change: { s: 'sent' } }])).toBe(false)
    await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'read' } }])
    const file = join(dir, 'messages', (await readdir(join(dir, 'messages')))[0]!)
    const lines = (await readFile(file, 'utf-8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    expect(JSON.parse(lines[1]!)).toEqual({ p: 'a', st: { s: 'read' } })
  })

  it('keeps the reason of an error and lets a later state replace it', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'pending')])
    await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'error', e: 'no route' } }])
    expect(await state(new ChatStore(dir, logger))).toMatchObject({ status: 'error', statusError: 'no route' })
    await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'sent' } }])
    const message = await state(new ChatStore(dir, logger))
    expect(message?.status).toBe('sent')
    expect(message?.statusError).toBeUndefined()
  })

  it('reads the chat file once, not once per change', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'pending')])
    const spy = (store as unknown as { readAll: (id: string) => Promise<unknown> })
    const original = spy.readAll.bind(store)
    let reads = 0
    spy.readAll = async (id: string) => { reads++; return original(id) }
    for (const s of ['sent', 'delivered', 'read'] as const) await store.setStatuses(CHAT, [{ id: 'a', change: { s } }])
    expect(reads).toBeLessThanOrEqual(1)
  })

  it('carries the state through a trim', async () => {
    const store = new ChatStore(dir, logger)
    const many = Array.from({ length: WHATSAPP_LIMITS.maxMessagesPerChat + 1_001 }, (_, i) => mine(`m${i}`, i + 1, 'sent'))
    // the first three are the newest by time, so the trim keeps them
    const newest = [0, 1, 2].map((i) => mine(`n${i}`, 5_000_000 + i, 'sent'))
    await store.addMessages(CHAT, newest)
    await store.setStatuses(CHAT, [{ id: 'n1', change: { s: 'read' } }])
    await store.addMessages(CHAT, many)
    const all = await new ChatStore(dir, logger).getAllMessages(CHAT)
    expect(all.length).toBe(WHATSAPP_LIMITS.maxMessagesPerChat)
    expect(all.find((m) => m.id === 'n1')?.status).toBe('read')
  }, 60_000)

  it('keeps the further state when two chats of one person merge', async () => {
    const LID = '111@lid'
    const store = new ChatStore(dir, logger)
    await store.addMessages(LID, [mine('a', 10, 'sent')])
    await store.addMessages(CHAT, [mine('a', 10, 'sent')])
    await store.setStatuses(LID, [{ id: 'a', change: { s: 'read' } }])
    await store.learnAliases([{ lid: LID, pn: CHAT }])
    expect((await state(store))?.status).toBe('read')
  })
})
