import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { applyReaction, isValidReactionEmoji } from './reactions.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const PN = '4915112345678@s.whatsapp.net'
const LID = '1234567890123@lid'
const PERSON_PN = '4916000000000@s.whatsapp.net'
const PERSON_LID = '999@lid'
const msg = (id: string, ts: number): WhatsAppMessage => ({ id, ts, fromMe: false, sender: PN, kind: 'text', text: id })

describe('isValidReactionEmoji: exactly one emoji', () => {
  it('accepts a family with skin tones (19 units) and keycaps', () => {
    for (const ok of ['👨🏻‍👩🏻‍👧🏻‍👦🏻', '1️⃣', '#️⃣', '🇩🇪', '❤️']) expect(isValidReactionEmoji(ok)).toBe(true)
  })

  it('refuses a row of emoji, digits with an emoji, and loose joiners', () => {
    for (const bad of ['👍👍', '👍'.repeat(8), '123456789012345👍', '1👍', '#', '*', '👍\u200d\u200d', '👍\u200d', '🇩🇪🇩']) expect(isValidReactionEmoji(bad)).toBe(false)
  })
})

describe('applyReaction: own reaction by order of arrival', () => {
  it('lets a later own change win even when the server clock is ahead', () => {
    const list = applyReaction(undefined, { sender: 'me', emoji: '👍', ts: 5000 })
    expect(applyReaction(list, { sender: 'me', emoji: '❤', ts: 100 }, true)[0]?.emoji).toBe('❤')
    expect(applyReaction(list, { sender: 'me', emoji: '❤', ts: 100 })[0]?.emoji).toBe('👍')
    expect(applyReaction([{ sender: 'x', emoji: '👍', ts: 5000 }], { sender: 'x', emoji: '❤', ts: 100 }, true)[0]?.emoji).toBe('👍')
  })
})

describe('ChatStore: reactions, aliases and early reactions', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-react-rev-')) })
  afterEach(async () => { vi.useRealTimers(); await rm(dir, { recursive: true, force: true }) })

  it('merges the reaction of a LID and of the number of one person into one entry', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('a', 10)])
    await store.addMessages(LID, [msg('a', 10)])
    // Before the pair is known the person reacted under the LID, in the other chat file.
    await store.setReaction(LID, 'a', { sender: PERSON_LID, emoji: '👍', ts: 20 })
    await store.setReaction(PN, 'a', { sender: PERSON_PN, emoji: '😂', ts: 30 })
    await store.learnAliases([{ lid: LID, pn: PN }, { lid: PERSON_LID, pn: PERSON_PN }])
    const reactions = (await store.getMessages(PN, 10)).messages.find((m) => m.id === 'a')?.reactions
    expect(reactions).toEqual([{ sender: PERSON_PN, emoji: '😂', ts: 30 }])
  })

  it('reads an old reaction of a LID under the number once the pair is known', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('a', 10)])
    await store.setReaction(PN, 'a', { sender: PERSON_LID, emoji: '👍', ts: 20 })
    await store.learnAliases([{ lid: PERSON_LID, pn: PERSON_PN }])
    await store.setReaction(PN, 'a', { sender: PERSON_PN, emoji: '❤', ts: 30 })
    expect((await store.getMessages(PN, 10)).messages[0]?.reactions).toEqual([{ sender: PERSON_PN, emoji: '❤', ts: 30 }])
  })

  it('applies a reaction that came before its message', async () => {
    const store = new ChatStore(dir, logger)
    await store.upsertChat(PN, {})
    expect(await store.setReaction(PN, 'late', { sender: PN, emoji: '👍', ts: 20 })).toBe(false)
    await store.addMessages(PN, [msg('late', 10)])
    expect((await new ChatStore(dir, logger).getMessages(PN, 10)).messages[0]?.reactions).toEqual([{ sender: PN, emoji: '👍', ts: 20 }])
  })

  it('drops a waiting reaction after a minute', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const store = new ChatStore(dir, logger)
    await store.upsertChat(PN, {})
    await store.setReaction(PN, 'late', { sender: PN, emoji: '👍', ts: 20 })
    vi.setSystemTime(Date.now() + 61_000)
    await store.addMessages(PN, [msg('late', 10)])
    expect((await store.getMessages(PN, 10)).messages[0]?.reactions).toBeUndefined()
  })

  it('takes the own reaction in order of arrival', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('a', 10)])
    await store.setReaction(PN, 'a', { sender: 'me', emoji: '👍', ts: 9_000_000_000 })
    expect(await store.setReaction(PN, 'a', { sender: 'me', emoji: '❤', ts: 100 })).toBe(true)
    expect((await new ChatStore(dir, logger).getMessages(PN, 10)).messages[0]?.reactions?.[0]?.emoji).toBe('❤')
  })
})

describe('limits and incoming reactions', () => {
  it('limits the route to 20 reactions per minute', async () => {
    const { EXPENSIVE_ROUTE_RULES } = await import('../auth/session-write-rate-limit.js')
    expect(EXPENSIVE_ROUTE_RULES.find((r) => r.name === 'whatsapp-reaction')).toMatchObject({ limit: 20, windowMs: 60_000 })
  })

  it('ignores an incoming text that is not one emoji', async () => {
    const { reactionOfEvent } = await import('./reactions.js')
    const event = (text: string) => ({ key: { remoteJid: PN, id: 'M1' }, reaction: { key: { remoteJid: PN, id: 'R1', fromMe: false }, text, senderTimestampMs: 5000 } })
    expect(reactionOfEvent(event('👍👍👍'))).toBeNull()
    expect(reactionOfEvent(event('12👍'))).toBeNull()
    expect(reactionOfEvent(event('👍'))?.change.emoji).toBe('👍')
  })
})
