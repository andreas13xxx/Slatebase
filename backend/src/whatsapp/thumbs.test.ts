import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WAMessage } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { MediaStore } from './media-store.js'
import { isJpeg, isStoredMediaName, thumbFileName } from './media.js'
import { normalizeMessage } from './normalize.js'
import { WhatsAppChatNotFoundError } from './errors.js'
import { WhatsAppConfigStore } from './config-store.js'
import { WhatsAppService } from './service.js'
import { WHATSAPP_LIMITS, type WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const PN = '4915112345678@s.whatsapp.net'
const LID = '1234567890123@lid'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
const wa = (message: unknown): WAMessage => ({ key: { remoteJid: PN, id: 'M1', fromMe: false }, messageTimestamp: 1_700_000_000, message }) as WAMessage
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts, fromMe: false, sender: PN, kind: 'video', text: '', ...extra })

describe('preview picture: normalize', () => {
  it('returns the jpegThumbnail of an image, a video and a round video', () => {
    expect(normalizeMessage(wa({ videoMessage: { jpegThumbnail: JPEG } }))?.thumb?.equals(JPEG)).toBe(true)
    expect(normalizeMessage(wa({ imageMessage: { jpegThumbnail: JPEG } }))?.thumb?.equals(JPEG)).toBe(true)
    expect(normalizeMessage(wa({ ptvMessage: { jpegThumbnail: JPEG } }))?.thumb?.equals(JPEG)).toBe(true)
  })

  it('drops a missing, empty, oversized or non-JPEG thumbnail, and one on a kind that has no preview', () => {
    expect(normalizeMessage(wa({ videoMessage: {} }))?.thumb).toBeUndefined()
    expect(normalizeMessage(wa({ videoMessage: { jpegThumbnail: new Uint8Array(0) } }))?.thumb).toBeUndefined()
    expect(normalizeMessage(wa({ videoMessage: { jpegThumbnail: Buffer.from('<svg onload=x>') } }))?.thumb).toBeUndefined()
    const big = Buffer.concat([JPEG, Buffer.alloc(WHATSAPP_LIMITS.maxThumbBytes)])
    expect(normalizeMessage(wa({ videoMessage: { jpegThumbnail: big } }))?.thumb).toBeUndefined()
    expect(normalizeMessage(wa({ documentMessage: { jpegThumbnail: JPEG } }))?.thumb).toBeUndefined()
  })

  it('does not put the thumbnail into the media reference', () => {
    expect(normalizeMessage(wa({ videoMessage: { jpegThumbnail: JPEG, mimetype: 'video/mp4' } }))?.ref?.data).not.toContain('jpegThumbnail')
  })
})

describe('preview picture: names and bytes', () => {
  it('uses a name the media store accepts and checks the JPEG magic bytes', () => {
    expect(isStoredMediaName(thumbFileName('3EB0/../A1'))).toBe(true)
    expect(isJpeg(JPEG)).toBe(true)
    expect(isJpeg(Buffer.from('GIF89a'))).toBe(false)
    expect(isJpeg(Buffer.alloc(0))).toBe(false)
  })
})

describe('preview picture: merge of two chats', () => {
  let root: string
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'wa-thumb-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('moves the thumbnail file and keeps the flag, whichever record wins', async () => {
    const mediaDir = join(root, 'media')
    const media = new MediaStore(mediaDir)
    const store = new ChatStore(join(root, 'chats'), logger, { mediaDir, avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
    // The number's record has no flag; the LID's record has it. The first one has a downloaded medium and wins.
    await store.addMessages(PN, [msg('v1', 10, { media: { file: 'v1.mp4', mime: 'video/mp4', size: 3 } }), msg('v2', 20)])
    await store.addMessages(LID, [msg('v1', 10, { thumb: true }), msg('v2', 20, { thumb: true }), msg('v3', 30, { thumb: true })])
    for (const id of ['v1', 'v2', 'v3']) await media.save(LID, thumbFileName(id), JPEG)
    await store.learnAliases([{ lid: LID, pn: PN }])

    const merged = (await store.getMessages(PN, 50)).messages
    expect(merged.map((m) => [m.id, m.thumb])).toEqual([['v1', true], ['v2', true], ['v3', true]])
    for (const id of ['v1', 'v2', 'v3']) expect(await media.read(PN, thumbFileName(id))).toEqual(JPEG)
    expect(await media.has(LID, thumbFileName('v1'))).toBe(false)
  })

  it('keeps an existing thumbnail of the number\'s chat when the LID has the same name', async () => {
    const mediaDir = join(root, 'media')
    const media = new MediaStore(mediaDir)
    const store = new ChatStore(join(root, 'chats'), logger, { mediaDir, avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
    await store.addMessages(PN, [msg('v1', 10, { thumb: true })])
    await store.addMessages(LID, [msg('v1', 10, { thumb: true })])
    await media.save(PN, thumbFileName('v1'), JPEG)
    await media.save(LID, thumbFileName('v1'), JPEG)
    await store.learnAliases([{ lid: LID, pn: PN }])
    expect(await media.read(PN, thumbFileName('v1'))).toEqual(JPEG)
    expect(await media.has(LID, thumbFileName('v1'))).toBe(false)
  })
})

describe('preview picture: service.getThumb', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-thumb-svc-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('serves JPEG bytes of the owner\'s message and says not found otherwise', async () => {
    const service = new WhatsAppService({
      config: new WhatsAppConfigStore(dir, logger), ownsVault: () => true,
      vault: { readText: async () => null, writeText: async () => {}, writeBinaryIfAbsent: async () => true },
      keyManager: { loadOrCreate: async () => {}, encrypt: (p) => ({ iv: '', ciphertext: p }), decrypt: (_i, c) => c },
      dataDir: dir, logger, hooks: { fileWritten: () => {}, changed: () => {} }, publish: () => {}, autoImportDelayMs: 20,
    })
    const store = new ChatStore(join(dir, 'whatsapp', 'chats', 'u1'), logger)
    await store.upsertChat(PN, { name: 'Anna' })
    await store.addMessages(PN, [msg('ok', 1, { thumb: true }), msg('none', 2), msg('gone', 3, { thumb: true }), msg('evil', 4, { thumb: true })])
    await store.flush()
    const media = new MediaStore(join(dir, 'whatsapp', 'media', 'u1'))
    await media.save(PN, thumbFileName('ok'), JPEG)
    await media.save(PN, thumbFileName('evil'), Buffer.from('<html>'))
    expect(await service.getThumb('u1', PN, 'ok')).toEqual(JPEG)
    for (const id of ['none', 'gone', 'evil', 'nope']) await expect(service.getThumb('u1', PN, id)).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    // Another user has no such chat.
    await expect(service.getThumb('u2', PN, 'ok')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
  })
})
