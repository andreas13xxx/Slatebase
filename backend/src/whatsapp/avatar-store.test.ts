import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AvatarStore, isJpeg } from './avatar-store.js'

const CHAT = '4915112345678@s.whatsapp.net'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

describe('AvatarStore', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-avatars-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('knows nothing about a chat at first', async () => {
    expect(await new AvatarStore(join(dir, 'a')).lookup(CHAT)).toEqual({ kind: 'unknown' })
  })

  it('stores a JPEG and gives it back', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    expect(await store.savePicture(CHAT, JPEG)).toBe(true)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'picture', data: JPEG })
  })

  it('refuses bytes that are not a JPEG', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    expect(isJpeg(Buffer.from('<svg onload=alert(1)>'))).toBe(false)
    expect(await store.savePicture(CHAT, Buffer.from('<svg onload=alert(1)>'))).toBe(false)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'unknown' })
  })

  it('remembers that a chat has no picture, and a later picture replaces that', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    await store.saveNone(CHAT)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'none' })
    await store.savePicture(CHAT, JPEG)
    expect((await store.lookup(CHAT)).kind).toBe('picture')
  })

  it('forgets a marker after a day', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    await store.saveNone(CHAT)
    const old = new Date(Date.now() - 25 * 60 * 60 * 1000)
    const { readdir } = await import('node:fs/promises')
    for (const name of await readdir(join(dir, 'a'))) await utimes(join(dir, 'a', name), old, old)
    expect(await store.lookup(CHAT)).toEqual({ kind: 'unknown' })
  })

  it('removes everything on destroy', async () => {
    const store = new AvatarStore(join(dir, 'a'))
    await store.savePicture(CHAT, JPEG)
    await store.destroy()
    expect(await store.lookup(CHAT)).toEqual({ kind: 'unknown' })
  })
})
