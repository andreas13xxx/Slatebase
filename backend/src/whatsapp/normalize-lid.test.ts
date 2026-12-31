import { describe, expect, it } from 'vitest'
import type { WAMessage } from '@whiskeysockets/baileys'
import { lidPairsOf, normalizeMessage } from './normalize.js'

const PN = '4915112345678@s.whatsapp.net'
const LID = '1234567890123@lid'
const GROUP = '120363000000000000@g.us'

const msg = (key: Partial<WAMessage['key']>): WAMessage => ({
  key: { id: 'M1', fromMe: false, ...key },
  messageTimestamp: 1_700_000_000,
  message: { conversation: 'Hallo' },
}) as WAMessage

describe('one person, two ids', () => {
  it('uses the number as the chat when the message comes by LID with the number as Alt', () => {
    const result = normalizeMessage(msg({ remoteJid: LID, remoteJidAlt: PN }))
    expect(result?.chatId).toBe(PN)
    expect(result?.message.sender).toBe(PN)
  })

  it('keeps the number when the message comes by number with the LID as Alt', () => {
    expect(normalizeMessage(msg({ remoteJid: PN, remoteJidAlt: LID }))?.chatId).toBe(PN)
  })

  it('uses the resolver for a LID without Alt', () => {
    expect(normalizeMessage(msg({ remoteJid: LID }), (jid) => (jid === LID ? PN : jid))?.chatId).toBe(PN)
    expect(normalizeMessage(msg({ remoteJid: LID }))?.chatId).toBe(LID)
  })

  it('canonicalizes the sender of a group message (participant / participantAlt)', () => {
    expect(normalizeMessage(msg({ remoteJid: GROUP, participant: LID, participantAlt: PN }))?.message.sender).toBe(PN)
    expect(normalizeMessage(msg({ remoteJid: GROUP, participant: PN, participantAlt: LID }))?.message.sender).toBe(PN)
    expect(normalizeMessage(msg({ remoteJid: GROUP, participant: LID }), (jid) => (jid === LID ? PN : jid))?.message.sender).toBe(PN)
  })

  it('lists the pairs a key names, in either order, ignoring device suffixes', () => {
    expect(lidPairsOf(msg({ remoteJid: LID, remoteJidAlt: PN }).key)).toEqual([{ lid: LID, pn: PN }])
    expect(lidPairsOf(msg({ remoteJid: '4915112345678:12@s.whatsapp.net', remoteJidAlt: LID }).key)).toEqual([{ lid: LID, pn: PN }])
    expect(lidPairsOf(msg({ remoteJid: GROUP, participant: LID, participantAlt: PN }).key)).toEqual([{ lid: LID, pn: PN }])
    expect(lidPairsOf(msg({ remoteJid: PN }).key)).toEqual([])
    expect(lidPairsOf(msg({ remoteJid: PN, remoteJidAlt: PN }).key)).toEqual([])
  })
})
