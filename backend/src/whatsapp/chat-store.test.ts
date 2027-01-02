import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const msg = (id: string, ts: number, text = id): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'text', text })

describe('ChatStore', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-chats-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('stores messages once, counts them and pages from the newest', async () => {
    const store = new ChatStore(dir, logger)
    expect(await store.addMessages(CHAT, [msg('a', 10), msg('b', 20), msg('c', 30)])).toBe(3)
    expect(await store.addMessages(CHAT, [msg('b', 20), msg('d', 40)])).toBe(1)
    const chat = await store.getChat(CHAT)
    expect(chat).toMatchObject({ count: 4, lastTs: 40, isGroup: false })
    const newest = await store.getMessages(CHAT, 2)
    expect(newest.messages.map((m) => m.id)).toEqual(['c', 'd'])
    expect(newest.hasMore).toBe(true)
    const older = await store.getMessages(CHAT, 2, 30)
    expect(older.messages.map((m) => m.id)).toEqual(['a', 'b'])
    expect(older.hasMore).toBe(false)
  })

  it('keeps a one-line preview of the newest message and ignores older ones that arrive later', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10, 'first'), { ...msg('b', 20, 'line one\n\n  line   two'), fromMe: true }])
    expect(await store.getChat(CHAT)).toMatchObject({ lastText: 'line one line two', lastKind: 'text', lastFromMe: true })
    await store.addMessages(CHAT, [msg('old', 5, 'older history')])
    expect((await store.getChat(CHAT))?.lastText).toBe('line one line two')
    await store.addMessages(CHAT, [{ ...msg('pic', 30, ''), kind: 'image' }])
    expect(await store.getChat(CHAT)).toMatchObject({ lastText: '', lastKind: 'image', lastFromMe: false })
  })

  it('removes a message locally: it vanishes from pages and the import, and a second delivery is not stored again', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10), msg('b', 20)])
    expect((await store.removeMessage(CHAT, 'a'))?.id).toBe('a')
    expect(await store.removeMessage(CHAT, 'a')).toBeNull()
    expect((await store.getMessages(CHAT, 10)).messages.map((m) => m.id)).toEqual(['b'])
    expect((await store.getAllMessages(CHAT)).map((m) => m.id)).toEqual(['b'])
    expect(await store.addMessages(CHAT, [msg('a', 10)])).toBe(0)
    // The tombstone survives a restart.
    const again = new ChatStore(dir, logger)
    expect((await again.getMessages(CHAT, 10)).messages.map((m) => m.id)).toEqual(['b'])
    expect(await again.addMessages(CHAT, [msg('a', 10)])).toBe(0)
  })

  it('lists pinned chats first, then by newest activity', async () => {
    const store = new ChatStore(dir, logger)
    const other = '4915199999999@s.whatsapp.net'
    await store.addMessages(CHAT, [msg('a', 10)])
    await store.addMessages(other, [{ ...msg('b', 50), sender: other }])
    expect((await store.listChats()).map((c) => c.id)).toEqual([other, CHAT])
    await store.setPinned(CHAT, true)
    expect((await store.listChats()).map((c) => c.id)).toEqual([CHAT, other])
    await store.setPinned(CHAT, false)
    await store.setPinned('unknown@s.whatsapp.net', true)
    expect((await store.listChats()).map((c) => c.id)).toEqual([other, CHAT])
  })

  it('applies a pin that came before its chat', async () => {
    const store = new ChatStore(dir, logger)
    await store.setPinned(CHAT, true)
    expect(await store.getChat(CHAT)).toBeNull()
    await store.addMessages(CHAT, [msg('a', 10)])
    expect((await store.getChat(CHAT))?.pinned).toBe(true)
    expect(await store.hasPinned()).toBe(true)
  })

  it('counts live incoming messages as unread, not the history nor own messages, until marked read', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('h1', 10), msg('h2', 20)])
    expect((await store.getChat(CHAT))?.unread).toBe(0)
    await store.addMessages(CHAT, [msg('l1', 30), { ...msg('mine', 31), fromMe: true }, msg('l2', 32)], { countUnread: true })
    expect((await store.getChat(CHAT))?.unread).toBe(2)
    await store.addMessages(CHAT, [msg('l1', 30)], { countUnread: true })
    expect((await store.getChat(CHAT))?.unread).toBe(2)
    expect(await store.markRead(CHAT)).toBe(true)
    expect((await store.getChat(CHAT))?.unread).toBe(0)
    expect(await store.markRead('nobody@s.whatsapp.net')).toBe(false)
  })

  it('does not lose a chat when two first calls race after a restart', async () => {
    const first = new ChatStore(dir, logger)
    await first.upsertChat(CHAT, { name: 'Anna' })
    await first.flush()
    const second = new ChatStore(dir, logger)
    await Promise.all([
      second.upsertChat('111@s.whatsapp.net', { name: 'Eins' }),
      second.upsertChat('222@s.whatsapp.net', { name: 'Zwei' }),
      second.addMessages(CHAT, [msg('a', 10)]),
    ])
    expect((await second.listChats()).map((c) => c.id).sort()).toEqual([CHAT, '111@s.whatsapp.net', '222@s.whatsapp.net'].sort())
  })

  it('reads a chat list from before the unread counter as zero unread', async () => {
    const { mkdir, writeFile } = await import('node:fs/promises')
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'chats.json'), JSON.stringify({ [CHAT]: { id: CHAT, name: 'Alt', isGroup: false, lastTs: 5, count: 1 } }))
    expect((await new ChatStore(dir, logger).getChat(CHAT))?.unread).toBe(0)
  })

  it('attaches a medium fetched later, hides the reference from clients and keeps it after a restart', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [{ ...msg('a', 10), kind: 'image', mediaRef: { type: 'imageMessage', data: '{"url":"x"}' } }, msg('b', 20)])
    expect((await store.getMessages(CHAT, 10)).messages[0]).toMatchObject({ id: 'a', mediaLoadable: true })
    expect((await store.getMessages(CHAT, 10)).messages[0]).not.toHaveProperty('mediaRef')
    expect((await store.getMessages(CHAT, 10)).messages[1]).not.toHaveProperty('mediaLoadable')
    expect(await store.attachMedia(CHAT, 'a', { file: 'a.jpg', mime: 'image/jpeg', size: 3 })).toBe(true)
    expect(await store.attachMedia(CHAT, 'nope', { file: 'n.jpg', mime: 'image/jpeg', size: 3 })).toBe(false)
    await store.flush()
    const again = new ChatStore(dir, logger)
    const first = (await again.getMessages(CHAT, 10)).messages[0]
    expect(first).toMatchObject({ id: 'a', media: { file: 'a.jpg' } })
    expect(first).not.toHaveProperty('mediaLoadable')
    expect((await again.findMessage(CHAT, 'a'))?.mediaRef).toBeUndefined()
    expect(await again.addMessages(CHAT, [msg('a', 10)])).toBe(0)
    expect((await again.getChat(CHAT))?.count).toBe(2)
  })

  it('keeps the list after a restart and knows what it already holds', async () => {
    const first = new ChatStore(dir, logger)
    await first.upsertChat(CHAT, { name: 'Anna' })
    await first.addMessages(CHAT, [msg('a', 10)])
    await first.flush()
    const second = new ChatStore(dir, logger)
    expect(await second.listChats()).toMatchObject([{ id: CHAT, name: 'Anna', count: 1 }])
    expect(await second.addMessages(CHAT, [msg('a', 10), msg('b', 20)])).toBe(1)
  })

  it('names chats without ever replacing a name by an empty one, and marks groups', async () => {
    const store = new ChatStore(dir, logger)
    await store.upsertChat('123-456@g.us', { name: 'Familie' })
    await store.upsertChat('123-456@g.us', { name: '  ' })
    await store.upsertChat(CHAT, {})
    await store.upsertChat(CHAT, { name: 'Pushname', onlyIfUnnamed: true })
    await store.upsertChat(CHAT, { name: 'Zweiter', onlyIfUnnamed: true })
    await store.renameExisting('unknown@s.whatsapp.net', 'x')
    const chats = Object.fromEntries((await store.listChats()).map((c) => [c.id, c]))
    expect(chats['123-456@g.us']).toMatchObject({ name: 'Familie', isGroup: true })
    expect(chats[CHAT]?.name).toBe('Pushname')
    expect(chats['unknown@s.whatsapp.net']).toBeUndefined()
  })

  it('skips unreadable lines and says nothing is lost', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10)])
    const { writeFile, readdir: ls } = await import('node:fs/promises')
    const folder = join(dir, 'messages')
    const [file] = await ls(folder)
    await writeFile(join(folder, file!), `{"id":"a","ts":10,"fromMe":false,"sender":"x","kind":"text","text":"a"}\nkaputt\n`)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 10)).messages.map((m) => m.id)).toEqual(['a'])
  })

  it('removes everything with destroy', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('a', 10)])
    await store.flush()
    await store.destroy()
    await expect(readdir(dir)).rejects.toThrow()
    expect(await store.counts()).toEqual({ chats: 0, messages: 0 })
  })
})
