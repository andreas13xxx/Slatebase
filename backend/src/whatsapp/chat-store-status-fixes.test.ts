import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readdir, rename, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const mine = (id: string, ts: number, status?: WhatsAppMessage['status']): WhatsAppMessage => ({ id, ts, fromMe: true, sender: 'me', kind: 'text', text: id, ...(status ? { status } : {}) })

describe('ChatStore delivery states: review fixes', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-status-fix-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('takes an own message without a state into an existing cache, so later ticks are written', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'sent')])
    await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'delivered' } }])
    await store.addMessages(CHAT, [mine('b', 11)])
    expect(await store.setStatuses(CHAT, [{ id: 'b', change: { s: 'read' } }])).toBe(true)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 10)).messages.find((m) => m.id === 'b')?.status).toBe('read')
  })

  it('names the ids that are not stored', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'sent')])
    expect(await store.applyStatuses(CHAT, [{ id: 'zzz', change: { s: 'read' } }])).toEqual({ changed: false, unknown: ['zzz'] })
  })

  it('leaves the cache alone when the write fails, so the same state can be written later', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [mine('a', 10, 'sent')])
    await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'delivered' } }])
    const folder = join(dir, 'messages')
    const file = join(folder, (await readdir(folder))[0]!)
    await rename(file, file + '.bak')
    await mkdir(file)
    await expect(store.setStatuses(CHAT, [{ id: 'a', change: { s: 'read' } }])).rejects.toThrow()
    await rmdir(file)
    await rename(file + '.bak', file)
    expect(await store.setStatuses(CHAT, [{ id: 'a', change: { s: 'read' } }])).toBe(true)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 10)).messages[0]?.status).toBe('read')
  })
})
