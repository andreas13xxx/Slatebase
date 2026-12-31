import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { ChatStore } from './chat-store.js'
import { mediaTypeFor } from './media.js'
import type { WhatsAppMessage } from './types.js'

const CHAT = '4915112345678@s.whatsapp.net'
const msg = (id: string, ts: number): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'text', text: id })
const makeLogger = (): ILogger => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() })

describe('audit fixes: chat store', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-audit-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('stores a message again after a failed write instead of skipping it for good', async () => {
    const store = new ChatStore(dir, makeLogger())
    expect(await store.addMessages(CHAT, [msg('a', 10)])).toBe(1)
    // A directory where the message file goes makes the next append fail.
    const other = '4915199999999@s.whatsapp.net'
    await store.addMessages(other, [msg('x', 5)])
    const probe = new ChatStore(join(dir, 'p'), makeLogger())
    await probe.addMessages(CHAT, [msg('seed', 1)])
    const files = join(dir, 'p', 'messages')
    const { readdir } = await import('node:fs/promises')
    const [name] = await readdir(files)
    await rm(join(files, name!))
    await mkdir(join(files, name!))
    await expect(probe.addMessages(CHAT, [msg('b', 20)])).rejects.toThrow()
    await rm(join(files, name!), { recursive: true })
    expect(await probe.addMessages(CHAT, [msg('b', 20)])).toBe(1)
  })

  it('warns once when the chat limit is reached', async () => {
    const logger = makeLogger()
    const store = new ChatStore(dir, logger)
    const { WHATSAPP_LIMITS } = await import('./types.js')
    const limit = vi.spyOn(WHATSAPP_LIMITS, 'maxChats', 'get').mockReturnValue(1 as never)
    try {
      await store.upsertChat('1@s.whatsapp.net', {})
      await store.upsertChat('2@s.whatsapp.net', {})
      await store.upsertChat('3@s.whatsapp.net', {})
    } finally { limit.mockRestore() }
    expect(logger.warn).toHaveBeenCalledTimes(1)
  })
})

describe('audit fixes: auth state and media types', () => {
  it('never lets a document extension collide with the preview file', () => {
    expect(mediaTypeFor('document', 'text/plain', 'x.thb').ext).toBe('bin')
  })
})
