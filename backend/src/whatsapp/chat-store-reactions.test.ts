import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const LID = '111@lid'
const msg = (id: string, ts: number): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'text', text: id })

describe('ChatStore reactions', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-react-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('stores a reaction on its message, replaces and removes it, and reloads it from disk', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    expect(await store.setReaction(CHAT, 'a', { sender: CHAT, emoji: '👍', ts: 30 })).toBe(true)
    expect(await store.setReaction(CHAT, 'a', { sender: 'me', emoji: '❤️', ts: 31 })).toBe(true)
    expect(await store.setReaction(CHAT, 'a', { sender: CHAT, emoji: '😂', ts: 32 })).toBe(true)
    // the same again, and an older one: nothing to write
    expect(await store.setReaction(CHAT, 'a', { sender: CHAT, emoji: '😂', ts: 32 })).toBe(false)
    expect(await store.setReaction(CHAT, 'a', { sender: CHAT, emoji: '👍', ts: 1 })).toBe(false)
    const reload = new ChatStore(dir, logger)
    const page = await reload.getMessages(CHAT, 10)
    expect(page.messages.find((m) => m.id === 'a')?.reactions?.map((r) => `${r.sender === 'me' ? 'me' : 'p'}${r.emoji}`).sort()).toEqual(['me❤️', 'p😂'])
    expect(page.messages.find((m) => m.id === 'b')?.reactions).toBeUndefined()
    await reload.setReaction(CHAT, 'a', { sender: CHAT, emoji: '', ts: 40 })
    expect((await reload.getMessages(CHAT, 10)).messages[0]?.reactions?.map((r) => r.sender)).toEqual(['me'])
  })

  it('is no message: no unread, no preview, no count; a reaction to an unknown message is dropped', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10)], { countUnread: true })
    await store.setReaction(CHAT, 'a', { sender: CHAT, emoji: '👍', ts: 30 })
    expect(await store.getChat(CHAT)).toMatchObject({ count: 1, unread: 1, lastTs: 10, lastText: 'a' })
    expect(await store.setReaction(CHAT, 'missing', { sender: CHAT, emoji: '👍', ts: 30 })).toBe(false)
  })

  it('reads a chat file written before reactions existed', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10)])
    const file = join(dir, 'messages', (await import('node:fs/promises').then((f) => f.readdir(join(dir, 'messages'))))[0]!)
    expect(JSON.parse((await readFile(file, 'utf-8')).trim())).not.toHaveProperty('reactions')
    await writeFile(file, `${JSON.stringify(msg('old', 5))}\nnot json\n`)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 5)).messages.map((m) => m.id)).toEqual(['old'])
  })

  it('drops the reactions with the messages a trim removes', async () => {
    const store = new ChatStore(dir, logger)
    const many = Array.from({ length: WHATSAPP_LIMITS.maxMessagesPerChat + 1_001 }, (_, i) => msg(`m${i}`, i + 1))
    await store.addMessages(CHAT, many.slice(0, 5))
    await store.setReaction(CHAT, 'm4', { sender: CHAT, emoji: '👍', ts: 99 })
    await store.addMessages(CHAT, many.slice(5))
    const last = (await store.getMessages(CHAT, 5)).messages
    expect(last).toHaveLength(5)
    expect((await store.getAllMessages(CHAT)).find((m) => m.id === 'm4')?.reactions).toBeUndefined() // dropped with the old message
    expect((await store.getAllMessages(CHAT)).length).toBe(WHATSAPP_LIMITS.maxMessagesPerChat)
  })

  it('takes the reactions of both chats along when a LID chat is merged', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(LID, [{ ...msg('a', 10), sender: LID }, msg('only-lid', 12)])
    await store.setReaction(LID, 'a', { sender: LID, emoji: '👍', ts: 20 })
    await store.setReaction(LID, 'only-lid', { sender: 'me', emoji: '🙏', ts: 21 })
    await store.addMessages(CHAT, [msg('a', 10)])
    await store.setReaction(CHAT, 'a', { sender: 'me', emoji: '❤️', ts: 22 })
    await store.learnAliases([{ lid: LID, pn: CHAT }])
    const all = await store.getAllMessages(CHAT)
    expect(all.find((m) => m.id === 'a')?.reactions?.map((r) => r.emoji).sort()).toEqual(['❤️', '👍'])
    expect(all.find((m) => m.id === 'only-lid')?.reactions?.[0]?.emoji).toBe('🙏')
  })
})
