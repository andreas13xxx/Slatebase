import { describe, expect, it } from 'vitest'
import type { WAMessage } from '@whiskeysockets/baileys'
import { isConversationJid, nameFromJid, normalizeMessage, timestampOf } from './normalize.js'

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
