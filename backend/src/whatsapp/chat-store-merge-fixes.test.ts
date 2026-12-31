import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WAMessage } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import { ChatStore, toView } from './chat-store.js'
import { normalizeMessage } from './normalize.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const PN = '4915112345678@s.whatsapp.net'
const LID = '1234567890123@lid'
const LID2 = '9876543210987@lid'
const key = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 32)
const msg = (id: string, ts: number, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts, fromMe: false, sender: PN, kind: 'text', text: id, ...extra })

describe('ChatStore merge: review findings', () => {
  let root: string
  let dir: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-merge2-'))
    dir = join(root, 'chats', 'u1')
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })
  const siblings = () => ({ mediaDir: join(root, 'media'), avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })
  const ids = async (store: ChatStore, chat: string): Promise<string[]> => (await store.getMessages(chat, 50)).messages.map((m) => m.id)

  it('1: a message added while the pair is learned is not lost (running)', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(LID, [msg('a', 10)])
    const [, added] = await Promise.all([store.learnAliases([{ lid: LID, pn: PN }]), store.addMessages(LID, [msg('b', 20)])])
    expect(added).toBe(1)
    expect((await store.listChats()).map((c) => c.id)).toEqual([PN])
    expect(await ids(store, PN)).toEqual(['a', 'b'])
  })

  it('1: a message added while the store loads and merges is not lost (restart)', async () => {
    const seed = new ChatStore(dir, logger)
    await seed.addMessages(LID, [msg('a', 10)])
    await seed.flush()
    await writeFile(join(dir, 'aliases.json'), JSON.stringify({ [LID]: PN }))
    const store = new ChatStore(dir, logger)
    const results = await Promise.all([store.addMessages(LID, [msg('b', 20)]), store.addMessages(PN, [msg('c', 30)]), store.listChats()])
    expect(results[0]).toBe(1)
    expect(await ids(store, PN)).toEqual(['a', 'b', 'c'])
    expect((await store.listChats()).map((c) => c.id)).toEqual([PN])
  })

  it('2: two LIDs on one number keep the number\'s original file in the backup', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('own', 5)])
    await store.addMessages(LID, [msg('a', 10)])
    await store.addMessages(LID2, [msg('b', 20)])
    await store.learnAliases([{ lid: LID, pn: PN }])
    await store.learnAliases([{ lid: LID2, pn: PN }])
    expect(await ids(store, PN)).toEqual(['own', 'a', 'b'])
    const backup = join(root, 'chats', (await readdir(join(root, 'chats'))).find((n) => n.includes('.backup-'))!)
    const original = await readFile(join(backup, 'messages', `${key(PN)}.jsonl`), 'utf-8')
    expect(original.trim().split('\n').map((l) => (JSON.parse(l) as { id: string }).id)).toEqual(['own'])
  })

  it('3/5: a merge cut short is finished at the next start (media, picture, stray file)', async () => {
    const s = siblings()
    await mkdir(join(s.mediaDir, key(LID)), { recursive: true })
    await writeFile(join(s.mediaDir, key(LID), 'm1.jpg'), 'img')
    await mkdir(s.avatarsDir, { recursive: true })
    await writeFile(join(s.avatarsDir, `${key(LID)}.jpg`), 'pic')
    // State after a crash: the pair and the merged list are saved, the number's file has the message, the move did not run.
    const seed = new ChatStore(dir, logger)
    await seed.addMessages(PN, [msg('m1', 10)])
    await seed.flush()
    await mkdir(join(dir, 'messages'), { recursive: true })
    await writeFile(join(dir, 'messages', `${key(LID)}.jsonl`), JSON.stringify(msg('m1', 10)) + '\n')
    await writeFile(join(dir, 'aliases.json'), JSON.stringify({ [LID]: PN }))

    const store = new ChatStore(dir, logger, s)
    expect((await store.listChats()).map((c) => c.id)).toEqual([PN])
    expect(await readFile(join(s.mediaDir, key(PN), 'm1.jpg'), 'utf-8')).toBe('img')
    expect(await readFile(join(s.avatarsDir, `${key(PN)}.jpg`), 'utf-8')).toBe('pic')
    expect(await readdir(join(dir, 'messages'))).toEqual([`${key(PN)}.jsonl`])
  })

  it('3: the pair is saved before the merge starts', async () => {
    const s = siblings()
    await mkdir(join(root, 'imported'), { recursive: true })
    await writeFile(join(root, 'imported', 'vault1'), 'not a folder') // not a directory: ignored, merge runs
    const store = new ChatStore(dir, logger, s)
    await store.addMessages(LID, [msg('a', 10)])
    await store.learnAliases([{ lid: LID, pn: PN }])
    expect(JSON.parse(await readFile(join(dir, 'aliases.json'), 'utf-8'))).toEqual({ [LID]: PN })
  })

  it('4: a merge that fails leaves the chats as they were and is tried again at the next start', async () => {
    const seed = new ChatStore(dir, logger)
    await seed.addMessages(LID, [msg('a', 10)])
    await seed.addMessages(PN, [msg('b', 20)])
    await seed.flush()
    await writeFile(join(dir, 'aliases.json'), JSON.stringify({ [LID]: PN }))
    await writeFile(join(root, 'imported'), 'a file where a folder should be') // readdir fails with ENOTDIR
    const broken = new ChatStore(dir, logger, siblings())
    expect((await broken.listChats()).map((c) => c.id).sort()).toEqual([LID, PN].sort())
    await rm(join(root, 'imported'))
    const healed = new ChatStore(dir, logger, siblings())
    expect((await healed.listChats()).map((c) => c.id)).toEqual([PN])
    expect(await ids(healed, PN)).toEqual(['a', 'b'])
  })

  it('6: learnAliases tells whether a stored chat was merged', async () => {
    const store = new ChatStore(dir, logger)
    expect(await store.learnAliases([{ lid: LID, pn: PN }])).toBe(false)
    await store.addMessages(PN, [msg('a', 1)])
    expect(await store.learnAliases([{ lid: LID, pn: PN }])).toBe(false)
    const other = new ChatStore(join(root, 'chats', 'u2'), logger)
    await other.addMessages(LID, [msg('a', 1)])
    expect(await other.learnAliases([{ lid: LID, pn: PN }])).toBe(true)
  })

  it('8: a medium in the number\'s folder is not overwritten', async () => {
    const s = siblings()
    await mkdir(join(s.mediaDir, key(LID)), { recursive: true })
    await mkdir(join(s.mediaDir, key(PN)), { recursive: true })
    await writeFile(join(s.mediaDir, key(LID), 'same.jpg'), 'AAAA')
    await writeFile(join(s.mediaDir, key(PN), 'same.jpg'), 'BBBB')
    await writeFile(join(s.mediaDir, key(LID), 'diff.jpg'), 'AA')
    await writeFile(join(s.mediaDir, key(PN), 'diff.jpg'), 'BBBB')
    const store = new ChatStore(dir, logger, s)
    await store.addMessages(LID, [msg('a', 1)])
    await store.learnAliases([{ lid: LID, pn: PN }])
    expect(await readFile(join(s.mediaDir, key(PN), 'same.jpg'), 'utf-8')).toBe('BBBB')
    expect(await readFile(join(s.mediaDir, key(PN), 'diff.jpg'), 'utf-8')).toBe('BBBB')
    expect(await readdir(join(s.mediaDir, key(LID)))).toEqual(['diff.jpg']) // different content: kept, not lost
  })

  it('9: a pin that came before any chat survives the merge', async () => {
    const store = new ChatStore(dir, logger)
    await store.setPinned(LID, true)
    await store.learnAliases([{ lid: LID, pn: PN }])
    await store.addMessages(PN, [msg('a', 1)])
    expect((await store.getChat(PN))?.pinned).toBe(true)
  })

  it('10: unread counts both chats\' messages once', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(PN, [msg('a', 1), msg('b', 2)], { countUnread: true })
    await store.addMessages(LID, [msg('b', 2), msg('c', 3)], { countUnread: true })
    await store.learnAliases([{ lid: LID, pn: PN }])
    expect((await store.getChat(PN))?.unread).toBe(3)
  })

  it('7: the original addresses are kept for a download or a quote, and not shown to a client', () => {
    const raw = { key: { remoteJid: '120363000000000000@g.us', participant: LID, participantAlt: PN, id: 'M1', fromMe: false }, messageTimestamp: 1_700_000_000, message: { conversation: 'x' } } as unknown as WAMessage
    const result = normalizeMessage(raw)!
    expect(result.message.sender).toBe(PN)
    expect(result.message.origin).toEqual({ sender: LID })
    expect(toView(result.message)).not.toHaveProperty('origin')
    const direct = normalizeMessage({ key: { remoteJid: LID, remoteJidAlt: PN, id: 'M2', fromMe: false }, messageTimestamp: 1_700_000_000, message: { conversation: 'x' } } as unknown as WAMessage)!
    expect(direct.message.origin).toEqual({ chat: LID })
  })
})
