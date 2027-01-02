import { describe, expect, it } from 'vitest'
import type { WAMessage } from '@whiskeysockets/baileys'
import { hdParentOf, isConversationJid, nameFromJid, normalizeMessage, timestampOf } from './normalize.js'

const base = (message: unknown, key: Partial<WAMessage['key']> = {}, extra: Partial<WAMessage> = {}): WAMessage => ({
  key: { remoteJid: '4915112345678@s.whatsapp.net', id: 'M1', fromMe: false, ...key },
  messageTimestamp: 1_700_000_000,
  message: (message ?? null) as WAMessage['message'],
  ...extra,
}) as WAMessage

describe('normalizeMessage', () => {
  it('reads plain and extended text', () => {
    expect(normalizeMessage(base({ conversation: 'Hallo' }))?.message).toMatchObject({ id: 'M1', text: 'Hallo', kind: 'text', fromMe: false, ts: 1_700_000_000 })
    expect(normalizeMessage(base({ extendedTextMessage: { text: 'Link http://x' } }))?.message.text).toBe('Link http://x')
  })

  it('takes the caption of media and the kind', () => {
    expect(normalizeMessage(base({ imageMessage: { caption: 'Urlaub' } }))?.message).toMatchObject({ kind: 'image', text: 'Urlaub' })
    expect(normalizeMessage(base({ documentMessage: { fileName: 'a.pdf' } }))?.message).toMatchObject({ kind: 'document', fileName: 'a.pdf', text: '' })
    expect(normalizeMessage(base({ audioMessage: {} }))?.message.kind).toBe('audio')
  })

  it('reports what a medium claims, for the download decision', () => {
    const image = normalizeMessage(base({ imageMessage: { mimetype: 'image/jpeg', fileLength: { toNumber: () => 1234 } } }))
    expect(image?.claim).toEqual({ mime: 'image/jpeg', size: 1234 })
    expect(normalizeMessage(base({ audioMessage: {} }))?.claim).toEqual({ mime: undefined, size: null })
    expect(normalizeMessage(base({ conversation: 'x' }))?.claim).toBeUndefined()
  })

  it('keeps what fetching a medium later needs, without thumbnails', () => {
    const result = normalizeMessage(base({ imageMessage: { mimetype: 'image/jpeg', url: 'https://mmg/x', directPath: '/v/x', mediaKey: new Uint8Array([1, 2, 3]), fileLength: 9, jpegThumbnail: new Uint8Array(5000), scansSidecar: new Uint8Array(100) } }))
    expect(result?.ref?.type).toBe('imageMessage')
    const data = JSON.parse(result?.ref?.data ?? '{}') as Record<string, unknown>
    expect(Object.keys(data).sort()).toEqual(['directPath', 'fileLength', 'mediaKey', 'mimetype', 'url'])
    expect(JSON.stringify(data.mediaKey)).toContain('"type":"Buffer"')
    expect(normalizeMessage(base({ conversation: 'x' }))?.ref).toBeUndefined()
  })

  it('marks own messages and names group senders by their participant', () => {
    const own = normalizeMessage(base({ conversation: 'x' }, { fromMe: true }))
    expect(own?.message).toMatchObject({ fromMe: true, sender: 'me' })
    const group = normalizeMessage(base({ conversation: 'x' }, { remoteJid: '1203@g.us', participant: '4917@s.whatsapp.net' }, { pushName: 'Bob' }))
    expect(group).toMatchObject({ chatId: '1203@g.us', message: { sender: '4917@s.whatsapp.net', senderName: 'Bob' } })
  })

  it('drops what no person wrote: protocol, reactions, status, broadcasts, no time', () => {
    expect(normalizeMessage(base({ protocolMessage: { type: 0 } }))).toBeNull()
    expect(normalizeMessage(base({ reactionMessage: { text: '👍' } }))).toBeNull()
    expect(normalizeMessage(base({ conversation: 'x' }, { remoteJid: 'status@broadcast' }))).toBeNull()
    expect(normalizeMessage(base({ conversation: 'x' }, { remoteJid: '123@broadcast' }))).toBeNull()
    expect(normalizeMessage(base(undefined))).toBeNull()
    expect(normalizeMessage(base({ conversation: 'x' }, {}, { messageTimestamp: 0 }))).toBeNull()
  })
})

describe('helpers', () => {
  it('reads timestamps as numbers or Longs', () => {
    expect(timestampOf(5)).toBe(5)
    expect(timestampOf({ toNumber: () => 7 })).toBe(7)
    expect(timestampOf(undefined)).toBe(0)
  })
  it('tells conversations from the rest and names a jid by its number', () => {
    expect(isConversationJid('1@s.whatsapp.net')).toBe(true)
    expect(isConversationJid('status@broadcast')).toBe(false)
    expect(isConversationJid(null)).toBe(false)
    expect(nameFromJid('4915112345678:12@s.whatsapp.net')).toBe('4915112345678')
  })
})

describe('HD copies of photos and videos', () => {
  const hd = (type: string, parent = 'PARENT1') => base({
    messageContextInfo: { messageAssociation: { associationType: type, parentMessageKey: { remoteJid: '4915112345678@s.whatsapp.net', id: parent } } },
    associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg' } } },
  }, { id: 'CHILD1' })

  it('names the normal message an HD copy belongs to', () => {
    expect(hdParentOf(hd('HD_IMAGE_DUAL_UPLOAD'))).toBe('PARENT1')
    expect(hdParentOf(hd('HD_VIDEO_DUAL_UPLOAD'))).toBe('PARENT1')
    expect(hdParentOf(hd('MOTION_PHOTO'))).toBe('PARENT1')
    // as a decoded message brings it: the enum is a number
    expect(hdParentOf(hd(10 as unknown as string))).toBe('PARENT1')
    expect(hdParentOf(hd(12 as unknown as string))).toBe('PARENT1')
    expect(hdParentOf(hd(1 as unknown as string))).toBeNull()
    expect(normalizeMessage(hd('HD_IMAGE_DUAL_UPLOAD'))?.hdParentId).toBe('PARENT1')
  })

  it('leaves every other message alone, also one tied to another kind of parent', () => {
    expect(hdParentOf(base({ imageMessage: {} }))).toBeNull()
    expect(hdParentOf(hd('MEDIA_ALBUM'))).toBeNull()
    expect(normalizeMessage(base({ imageMessage: {} }))?.hdParentId).toBeUndefined()
  })
})
