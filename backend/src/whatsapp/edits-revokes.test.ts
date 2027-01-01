import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WAMessage } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { importChat, neutralizeLinks, renderMessage } from './importer.js'
import { contentChangeOfMessage, normalizeMessage } from './normalize.js'
import type { WhatsAppChat, WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'text', text: id, ...extra })
const protocol = (type: number, extra: object = {}): WAMessage => ({ key: { remoteJid: CHAT, id: 'P1', fromMe: false }, messageTimestamp: 200, message: { protocolMessage: { type, key: { remoteJid: CHAT, id: 'M1' }, ...extra } } }) as unknown as WAMessage
const CHAT_INFO: WhatsAppChat = { id: CHAT, name: 'Anna', isGroup: false, lastTs: 0, count: 0, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false }

describe('reading edits and revokes from protocol messages', () => {
  it('is no chat message, but a content change', () => {
    expect(normalizeMessage(protocol(0))).toBeNull()
    expect(contentChangeOfMessage(protocol(0))).toEqual({ chatId: CHAT, targetId: 'M1', kind: 'revoke', text: '', sender: CHAT })
    expect(contentChangeOfMessage(protocol(14, { editedMessage: { conversation: 'neu' } }))).toEqual({ chatId: CHAT, targetId: 'M1', kind: 'edit', text: 'neu', sender: CHAT })
    expect(contentChangeOfMessage(protocol(14, { editedMessage: { imageMessage: { caption: 'Bildtext' } } }))?.text).toBe('Bildtext')
  })
  it('ignores other protocol messages and plain messages', () => {
    expect(contentChangeOfMessage(protocol(3))).toBeNull()
    expect(contentChangeOfMessage({ key: { remoteJid: CHAT, id: 'X' }, messageTimestamp: 1, message: { conversation: 'hi' } } as unknown as WAMessage)).toBeNull()
  })
})

describe('ChatStore edits and revokes', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-edit-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('keeps the edit across a reload and marks the message', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'alt' })])
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu', sender: CHAT })).toBe(true)
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu', sender: CHAT })).toBe(false)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 10)).messages[0]).toMatchObject({ text: 'neu', edited: true })
  })
  it('hides a deleted message for clients but keeps its text on disk; unknown ids do nothing', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'geheim', fileName: 'a.pdf' })])
    expect(await store.setContentChange(CHAT, 'NOPE', { kind: 'revoke', text: '', sender: CHAT })).toBe(false)
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'revoke', text: '', sender: CHAT })).toBe(true)
    const reread = new ChatStore(dir, logger)
    expect((await reread.getMessages(CHAT, 10)).messages[0]).toMatchObject({ deleted: true, text: '' })
    expect(JSON.stringify((await reread.getMessages(CHAT, 10)).messages)).not.toContain('geheim')
    expect((await reread.findMessage(CHAT, 'M1'))?.text).toBe('geheim')
  })
})

describe('ChatStore edits and revokes: who may change, held changes, preview, merge, trim', () => {
  const GROUP = '123-1@g.us'
  const BOB = '4915999@s.whatsapp.net'
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-edit2-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })
  const text = async (store: ChatStore, chat: string, id: string) => (await store.findMessage(chat, id))

  it('needs the sender of the original for an edit, and for a revoke in a one-to-one chat', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'alt' })])
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'fremd', sender: BOB })).toBe(false)
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'revoke', text: '', sender: 'me' })).toBe(false)
    expect(await text(store, CHAT, 'M1')).toMatchObject({ text: 'alt' })
    expect((await text(store, CHAT, 'M1'))?.deleted).toBeUndefined()
    // an own message is changed by 'me'
    await store.addMessages(CHAT, [msg('M2', 11, { fromMe: true, sender: 'me', text: 'eigen' })])
    expect(await store.setContentChange(CHAT, 'M2', { kind: 'edit', text: 'eigen 2', sender: 'me' })).toBe(true)
  })

  it('in a group an edit needs the sender, a revoke by another member counts (admin revoke)', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(GROUP, [msg('G1', 10, { sender: CHAT, text: 'hallo' }), msg('G2', 11, { sender: CHAT, text: 'zwei' })])
    expect(await store.setContentChange(GROUP, 'G1', { kind: 'edit', text: 'fremd', sender: BOB })).toBe(false)
    expect(await store.setContentChange(GROUP, 'G1', { kind: 'revoke', text: '', sender: BOB })).toBe(true)
    expect(await store.setContentChange(GROUP, 'G2', { kind: 'edit', text: 'zwei neu', sender: CHAT })).toBe(true)
  })

  it('holds a change for a message that is not stored yet and applies it when the message arrives', async () => {
    const store = new ChatStore(dir, logger)
    expect(await store.setContentChange(CHAT, 'LATE', { kind: 'revoke', text: '', sender: CHAT })).toBe(false)
    expect(await store.setContentChange(CHAT, 'FAKE', { kind: 'revoke', text: '', sender: BOB })).toBe(false)
    await store.addMessages(CHAT, [msg('LATE', 10, { text: 'geheim' }), msg('FAKE', 11, { text: 'bleibt' })])
    expect(await store.isDeleted(CHAT, 'LATE')).toBe(true)
    expect((await store.getMessages(CHAT, 10)).messages.find((m) => m.id === 'LATE')).toMatchObject({ deleted: true, text: '' })
    // a held change of the wrong sender is refused when it is applied
    expect((await store.findMessage(CHAT, 'FAKE'))?.deleted).toBeUndefined()
    // an edit that waited is applied once the message arrives
    expect(await store.setContentChange(CHAT, 'E', { kind: 'edit', text: 'neu', sender: CHAT })).toBe(false)
    await store.addMessages(CHAT, [msg('E', 12, { text: 'alt' })])
    expect(await text(store, CHAT, 'E')).toMatchObject({ text: 'neu', edited: true })
  })

  it('keeps at most a capped number of held changes per chat', async () => {
    const store = new ChatStore(dir, logger)
    for (let i = 0; i < 250; i++) await store.setContentChange(CHAT, `X${i}`, { kind: 'revoke', text: '', sender: CHAT })
    await store.addMessages(CHAT, [msg('X0', 1), msg('X249', 2)])
    expect(await store.isDeleted(CHAT, 'X0')).toBe(false)
    expect(await store.isDeleted(CHAT, 'X249')).toBe(true)
  })

  it('updates the list preview: edited text, or a deleted flag instead of the text', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'alt' })])
    await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu', sender: CHAT })
    expect(await store.getChat(CHAT)).toMatchObject({ lastText: 'neu' })
    await store.setContentChange(CHAT, 'M1', { kind: 'revoke', text: '', sender: CHAT })
    const chat = await store.getChat(CHAT)
    expect(chat).toMatchObject({ lastText: '', lastDeleted: true })
    await store.addMessages(CHAT, [msg('M2', 20, { text: 'danach' })])
    expect((await store.getChat(CHAT))?.lastDeleted).toBeUndefined()
  })

  it('keeps edited and deleted flags when two chats are merged', async () => {
    const LID = '111@lid'
    const PN = '4915111@s.whatsapp.net'
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('a', 10, { sender: PN }), msg('b', 20, { sender: PN })])
    await store.addMessages(LID, [msg('a', 10, { sender: LID }), msg('b', 20, { sender: LID })])
    await store.setContentChange(LID, 'a', { kind: 'revoke', text: '', sender: LID })
    await store.setContentChange(LID, 'b', { kind: 'edit', text: 'b neu', sender: LID })
    await store.learnAliases([{ lid: LID, pn: PN }])
    const merged = new ChatStore(dir, logger)
    expect(await merged.findMessage(PN, 'a')).toMatchObject({ deleted: true })
    expect(await merged.findMessage(PN, 'b')).toMatchObject({ edited: true, text: 'b neu' })
  })

  it('keeps edits and deletions when the chat file is trimmed', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'alt' }), msg('M2', 11, { text: 'weg' })])
    await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu', sender: CHAT })
    await store.setContentChange(CHAT, 'M2', { kind: 'revoke', text: '', sender: CHAT })
    await (store as unknown as { trim(chatId: string): Promise<void> }).trim(CHAT)
    const reread = new ChatStore(dir, logger)
    expect(await reread.findMessage(CHAT, 'M1')).toMatchObject({ text: 'neu', edited: true })
    expect(await reread.findMessage(CHAT, 'M2')).toMatchObject({ deleted: true })
  })
})

describe('import of deleted messages and link syntax', () => {
  it('leaves a deleted message out of the notes', async () => {
    const files = new Map<string, string>()
    const vault = { readText: async (_v: string, p: string) => files.get(p) ?? null, writeText: async (_v: string, p: string, c: string) => { files.set(p, c) }, writeBinaryIfAbsent: async () => true }
    const memoryDir = await mkdtemp(join(tmpdir(), 'wa-imp-'))
    try {
      const result = await importChat({ vault, memoryDir }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT_INFO, [msg('A', 1_000_000, { text: 'bleibt' }), msg('B', 1_000_001, { text: 'weg', deleted: true })])
      expect(result.messages).toBe(1)
      const all = [...files.values()].join('\n')
      expect(all).toContain('bleibt')
      expect(all).not.toContain('weg')
    } finally { await rm(memoryDir, { recursive: true, force: true }) }
  })
  it('neutralizes [[ and ![[ in text, file name and sender, and leaves tags alone', () => {
    expect(neutralizeLinks('a [[Note]] b ![[img.png]] #tag')).toBe('a \\[\\[Note]] b !\\[\\[img.png]] #tag')
    const text = renderMessage(msg('A', 1_000_000, { text: 'siehe [[Privat/Tagebuch]] #idee', senderName: '[[Boss]]' }), CHAT_INFO, 'Europe/Berlin')
    expect(text).toContain('\\[\\[Privat/Tagebuch]] #idee')
    expect(text).toContain('\\[\\[Boss]]')
    expect(text).not.toMatch(/(^|[^\\])\[\[/)
    const doc = renderMessage(msg('B', 1_000_000, { kind: 'document', fileName: '![[x]].pdf', text: '' }), CHAT_INFO, 'Europe/Berlin')
    expect(doc).toContain('!\\[\\[x]].pdf')
  })
  it('keeps the embed of an attachment the importer wrote itself', () => {
    const text = renderMessage(msg('C', 1_000_000, { kind: 'image', media: { file: 'C.jpg', mime: 'image/jpeg', size: 1 } }), CHAT_INFO, 'Europe/Berlin', 'WhatsApp/Anna/attachments/C.jpg')
    expect(text).toContain('![[WhatsApp/Anna/attachments/C.jpg|240]]')
  })
})
