import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const PN = '4915112345678@s.whatsapp.net'
const LID = '1234567890123@lid'
const key = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 32)
const msg = (id: string, ts: number, sender = PN): WhatsAppMessage => ({ id, ts, fromMe: false, sender, kind: 'text', text: id })

describe('ChatStore: one person with a LID and a number', () => {
  let root: string
  let dir: string
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'wa-merge-'))
    dir = join(root, 'chats', 'u1')
  })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  const siblings = () => ({ mediaDir: join(root, 'media'), avatarsDir: join(root, 'avatars'), importedDir: join(root, 'imported') })

  it('stores a later LID message in the number chat once the pair is known', async () => {
    const store = new ChatStore(dir, logger)
    await store.learnAliases([{ lid: LID, pn: PN }])
    expect(await store.addMessages(PN, [msg('a', 10)])).toBe(1)
    expect(await store.addMessages(LID, [msg('a', 10), msg('b', 20)])).toBe(1)
    expect((await store.listChats()).map((c) => c.id)).toEqual([PN])
    expect((await store.getChat(PN))?.count).toBe(2)
  })

  it('merges existing chats without duplicate messages, backs up first and keeps the pair after a restart', async () => {
    const first = new ChatStore(dir, logger, siblings())
    await first.addMessages(PN, [msg('a', 10), msg('b', 20)])
    await first.addMessages(LID, [msg('b', 20), msg('c', 30, LID)], { countUnread: true })
    await first.upsertChat(LID, { name: 'Anna' })
    await first.setPinned(LID, true)
    expect((await first.listChats()).length).toBe(2)
    await first.flush()

    await first.learnAliases([{ lid: LID, pn: PN }])
    const chats = await first.listChats()
    expect(chats.map((c) => c.id)).toEqual([PN])
    expect(chats[0]).toMatchObject({ count: 3, lastTs: 30, pinned: true, name: 'Anna' })
    expect((await first.getMessages(PN, 10)).messages.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect((await first.getMessages(PN, 10)).messages.find((m) => m.id === 'c')?.sender).toBe(PN)

    const backups = (await readdir(join(root, 'chats'))).filter((n) => n.startsWith('u1.backup-'))
    expect(backups).toHaveLength(1)
    const saved = JSON.parse(await readFile(join(root, 'chats', backups[0]!, 'chats.json'), 'utf-8')) as Record<string, unknown>
    expect(Object.keys(saved).sort()).toEqual([LID, PN].sort())
    expect(await readdir(join(root, 'chats', backups[0]!, 'messages'))).toHaveLength(2)

    const second = new ChatStore(dir, logger, siblings())
    expect(await second.addMessages(LID, [msg('d', 40)])).toBe(1)
    expect((await second.listChats()).map((c) => c.id)).toEqual([PN])
  })

  it('merges chats found on disk at load time when the pair was stored earlier', async () => {
    const seed = new ChatStore(dir, logger)
    await seed.addMessages(LID, [msg('x', 5, LID)])
    await seed.flush()
    await writeFile(join(dir, 'aliases.json'), JSON.stringify({ [LID]: PN }))
    const store = new ChatStore(dir, logger)
    expect((await store.listChats()).map((c) => c.id)).toEqual([PN])
    expect((await store.getMessages(PN, 10)).messages.map((m) => m.id)).toEqual(['x'])
  })

  it('moves media, picture and import memory to the number chat', async () => {
    const s = siblings()
    await mkdir(join(s.mediaDir, key(LID)), { recursive: true })
    await writeFile(join(s.mediaDir, key(LID), 'm1.jpg'), 'img')
    await mkdir(s.avatarsDir, { recursive: true })
    await writeFile(join(s.avatarsDir, `${key(LID)}.jpg`), 'pic')
    const memory = join(s.importedDir, 'vault1')
    await mkdir(memory, { recursive: true })
    await writeFile(join(memory, `${key(LID)}.ids`), 'a\nb\n')
    await writeFile(join(memory, `${key(PN)}.ids`), 'b\nc\n')
    await writeFile(join(memory, `${key(LID)}.folder`), 'Anna\n')

    const store = new ChatStore(dir, logger, s)
    await store.addMessages(LID, [msg('m1', 10, LID)])
    await store.addMessages(PN, [msg('z', 11)])
    await store.learnAliases([{ lid: LID, pn: PN }])

    expect(await readFile(join(s.mediaDir, key(PN), 'm1.jpg'), 'utf-8')).toBe('img')
    expect(await readdir(s.mediaDir)).toEqual([key(PN)])
    expect(await readFile(join(s.avatarsDir, `${key(PN)}.jpg`), 'utf-8')).toBe('pic')
    expect((await readFile(join(memory, `${key(PN)}.ids`), 'utf-8')).split('\n').filter(Boolean).sort()).toEqual(['a', 'b', 'c'])
    expect(await readFile(join(memory, `${key(PN)}.folder`), 'utf-8')).toBe('Anna\n')
  })

  it('ignores a pair that is not a LID and a number', async () => {
    const store = new ChatStore(dir, logger)
    await store.learnAliases([{ lid: PN, pn: LID }, { lid: 'x@g.us', pn: PN }])
    expect(await store.resolve(PN)).toBe(PN)
    expect(await store.resolve(LID)).toBe(LID)
  })

  it('removes merge backups with the rest on destroy', async () => {
    const store = new ChatStore(dir, logger)
    await store.addMessages(LID, [msg('x', 5, LID)])
    await store.learnAliases([{ lid: LID, pn: PN }])
    await store.destroy()
    expect(await readdir(join(root, 'chats'))).toEqual([])
  })
})
