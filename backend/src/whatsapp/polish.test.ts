import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { AvatarStore } from './avatar-store.js'
import { ChatStore } from './chat-store.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

describe('AvatarStore.invalidate', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-polish-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('drops a stored picture and a "has none" marker, so WhatsApp is asked again', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    await store.savePicture(CHAT, JPEG)
    await store.invalidate(CHAT)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'unknown' })
    await store.saveNone(CHAT)
    await store.invalidate(CHAT)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'unknown' })
  })

  it('does nothing for a chat it never saw', async () => {
    await expect(new AvatarStore(join(dir, 'a')).invalidate(CHAT)).resolves.toBeUndefined()
  })
})

describe('ChatStore name kind', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-polish-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('keeps where a name came from, also after a restart', async () => {
    const store = new ChatStore(dir, logger)
    await store.upsertChat(CHAT, { name: 'Anna', nameKind: 'book' })
    expect((await store.getChat(CHAT))?.nameKind).toBe('book')
    await store.flush()
    expect((await new ChatStore(dir, logger).getChat(CHAT))?.nameKind).toBe('book')
  })

  it('takes the new kind with a new name, and a kind for a name that did not change', async () => {
    const store = new ChatStore(dir, logger)
    await store.upsertChat(CHAT, { name: 'Anna', nameKind: 'push' })
    await store.upsertChat(CHAT, { name: 'Anna Schmidt', nameKind: 'book' })
    expect(await store.getChat(CHAT)).toMatchObject({ name: 'Anna Schmidt', nameKind: 'book' })
    await store.upsertChat(CHAT, { name: 'Anna Schmidt', nameKind: 'push' })
    expect((await store.getChat(CHAT))?.nameKind).toBe('push')
  })

  it('leaves a name alone when the patch only offers to fill an unnamed chat', async () => {
    const store = new ChatStore(dir, logger)
    await store.upsertChat(CHAT, { name: 'Anna', nameKind: 'book' })
    await store.upsertChat(CHAT, { name: '~anna_91', onlyIfUnnamed: true })
    expect(await store.getChat(CHAT)).toMatchObject({ name: 'Anna', nameKind: 'book' })
  })
})
