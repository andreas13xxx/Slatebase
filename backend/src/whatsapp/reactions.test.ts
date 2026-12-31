import { describe, expect, it } from 'vitest'
import type { WAMessage } from '@whiskeysockets/baileys'
import { normalizeMessage } from './normalize.js'
import { applyReaction, isValidReactionEmoji, mergeReactions, reactionOfEvent, reactionOfMessage } from './reactions.js'

const CHAT = '4915112345678@s.whatsapp.net'
const GROUP = '123-1@g.us'

describe('isValidReactionEmoji', () => {
  it('accepts emoji sequences and refuses text', () => {
    for (const ok of ['👍', '❤️', '👍🏽', '🇩🇪', '👨‍👩‍👧', '1️⃣']) expect(isValidReactionEmoji(ok)).toBe(true)
    for (const bad of ['', 'a', 'ok 👍', '1', '<b>', '👍'.repeat(20)]) expect(isValidReactionEmoji(bad)).toBe(false)
  })
})

describe('applyReaction / mergeReactions', () => {
  it('keeps one reaction per sender, replaces, removes and ignores older changes', () => {
    let list = applyReaction(undefined, { sender: 'a', emoji: '👍', ts: 10 })
    list = applyReaction(list, { sender: 'b', emoji: '❤️', ts: 11 })
    list = applyReaction(list, { sender: 'a', emoji: '😂', ts: 12 })
    expect(list.map((r) => `${r.sender}${r.emoji}`)).toEqual(['b❤️', 'a😂'])
    expect(applyReaction(list, { sender: 'a', emoji: '👍', ts: 5 })).toEqual(list)
    expect(applyReaction(list, { sender: 'a', emoji: '', ts: 13 }).map((r) => r.sender)).toEqual(['b'])
  })

  it('merges two lists, the newer reaction of a sender wins', () => {
    const merged = mergeReactions([{ sender: 'a', emoji: '👍', ts: 1 }], [{ sender: 'a', emoji: '😂', ts: 2 }, { sender: 'b', emoji: '🙏', ts: 3 }])
    expect(merged).toEqual([{ sender: 'a', emoji: '😂', ts: 2 }, { sender: 'b', emoji: '🙏', ts: 3 }])
    expect(mergeReactions(undefined, undefined)).toBeUndefined()
  })
})

describe('reading reactions from Baileys', () => {
  const reactionMsg = (key: WAMessage['key'], target: WAMessage['key'], text: string): WAMessage =>
    ({ key, messageTimestamp: 100, message: { reactionMessage: { key: target, text, senderTimestampMs: 100_000 } } }) as unknown as WAMessage

  it('is no chat message', () => {
    const raw = reactionMsg({ remoteJid: CHAT, id: 'R1', fromMe: false }, { remoteJid: CHAT, id: 'M1' }, '👍')
    expect(normalizeMessage(raw)).toBeNull()
    expect(reactionOfMessage(raw)).toEqual({ chatId: CHAT, targetId: 'M1', change: { sender: CHAT, emoji: '👍', ts: 100 } })
  })

  it('marks the own reaction (also from the phone) and reads a removal', () => {
    const own = reactionOfMessage(reactionMsg({ remoteJid: CHAT, id: 'R2', fromMe: true }, { remoteJid: CHAT, id: 'M1' }, ''))
    expect(own).toMatchObject({ targetId: 'M1', change: { sender: 'me', emoji: '' } })
  })

  it('names the group member and resolves a LID to the number', () => {
    const lid = '111@lid'
    const raw = reactionMsg({ remoteJid: GROUP, id: 'R3', fromMe: false, participant: lid }, { remoteJid: GROUP, id: 'M1' }, '🙏')
    const r = reactionOfMessage(raw, (jid) => (jid === lid ? '4915@s.whatsapp.net' : jid))
    expect(r?.change.sender).toBe('4915@s.whatsapp.net')
    expect(r?.chatId).toBe(GROUP)
  })

  it('reads the chat from a LID key with a number alt', () => {
    const raw = reactionMsg({ remoteJid: '111@lid', remoteJidAlt: CHAT, id: 'R4', fromMe: false }, { remoteJid: '111@lid', id: 'M1' }, '😮')
    expect(reactionOfMessage(raw)?.chatId).toBe(CHAT)
  })

  it('refuses text that is no emoji, the status feed and non-reactions', () => {
    expect(reactionOfMessage(reactionMsg({ remoteJid: CHAT, id: 'R5' }, { remoteJid: CHAT, id: 'M1' }, 'hallo'))).toBeNull()
    expect(reactionOfMessage(reactionMsg({ remoteJid: 'status@broadcast', id: 'R6' }, { id: 'M1' }, '👍'))).toBeNull()
    expect(reactionOfMessage({ key: { remoteJid: CHAT, id: 'X' }, message: { conversation: 'hi' } } as unknown as WAMessage)).toBeNull()
  })

  it('reads the messages.reaction event: target key for the chat, reaction key for the sender', () => {
    const event = { key: { remoteJid: GROUP, id: 'M1', fromMe: true }, reaction: { key: { remoteJid: GROUP, id: 'R7', fromMe: false, participant: '4915@s.whatsapp.net' }, text: '❤️', senderTimestampMs: 5000 } }
    expect(reactionOfEvent(event)).toEqual({ chatId: GROUP, targetId: 'M1', change: { sender: '4915@s.whatsapp.net', emoji: '❤️', ts: 5 } })
    const mine = { key: { remoteJid: CHAT, id: 'M2', fromMe: false }, reaction: { key: { remoteJid: CHAT, id: 'R8', fromMe: true }, text: '', senderTimestampMs: 6000 } }
    expect(reactionOfEvent(mine)?.change).toEqual({ sender: 'me', emoji: '', ts: 6 })
  })
})
