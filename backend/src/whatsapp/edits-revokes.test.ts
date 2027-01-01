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
    expect(contentChangeOfMessage(protocol(0))).toEqual({ chatId: CHAT, targetId: 'M1', kind: 'revoke', text: '' })
    expect(contentChangeOfMessage(protocol(14, { editedMessage: { conversation: 'neu' } }))).toEqual({ chatId: CHAT, targetId: 'M1', kind: 'edit', text: 'neu' })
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
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu' })).toBe(true)
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'edit', text: 'neu' })).toBe(false)
    expect((await new ChatStore(dir, logger).getMessages(CHAT, 10)).messages[0]).toMatchObject({ text: 'neu', edited: true })
  })
  it('hides a deleted message for clients but keeps its text on disk; unknown ids do nothing', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(CHAT, [msg('M1', 10, { text: 'geheim', fileName: 'a.pdf' })])
    expect(await store.setContentChange(CHAT, 'NOPE', { kind: 'revoke', text: '' })).toBe(false)
    expect(await store.setContentChange(CHAT, 'M1', { kind: 'revoke', text: '' })).toBe(true)
    const reread = new ChatStore(dir, logger)
    expect((await reread.getMessages(CHAT, 10)).messages[0]).toMatchObject({ deleted: true, text: '' })
    expect(JSON.stringify((await reread.getMessages(CHAT, 10)).messages)).not.toContain('geheim')
    expect((await reread.findMessage(CHAT, 'M1'))?.text).toBe('geheim')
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
    expect(text).toContain('![[WhatsApp/Anna/attachments/C.jpg]]')
  })
})
