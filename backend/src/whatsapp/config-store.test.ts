import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { WhatsAppConfigStore, checkWhatsAppFolder, sanitizeWhatsAppConfig } from './config-store.js'
import { DEFAULT_WHATSAPP_CONFIG } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }

describe('checkWhatsAppFolder', () => {
  it('cleans slashes and refuses hidden, empty and path-like folders', () => {
    expect(checkWhatsAppFolder(' /Chats/WhatsApp/ ')).toEqual({ ok: true, folder: 'Chats/WhatsApp' })
    for (const bad of ['', '  ', '../x', 'a/../b', '.hidden', 'a/.b', 'a:b', 'x'.repeat(201)]) {
      expect(checkWhatsAppFolder(bad).ok).toBe(false)
    }
  })
})

describe('sanitizeWhatsAppConfig', () => {
  it('keeps valid fields and drops the rest', () => {
    expect(sanitizeWhatsAppConfig({ vaultId: 'abcdef012345', folder: 'Orte', timezone: 'UTC', autoImport: true })).toEqual({ vaultId: 'abcdef012345', folder: 'Orte', timezone: 'UTC', autoImport: true })
    expect(sanitizeWhatsAppConfig({ autoImport: 'yes' })).toEqual({})
    expect(sanitizeWhatsAppConfig({ vaultId: 'nope', folder: '../x', timezone: 'Mars/Base' })).toEqual({})
    expect(sanitizeWhatsAppConfig('text')).toEqual({})
  })
})

describe('WhatsAppConfigStore', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-config-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('returns defaults, patches, and sanitizes a damaged file', async () => {
    const store = new WhatsAppConfigStore(dir, logger)
    expect(await store.get('u1')).toEqual(DEFAULT_WHATSAPP_CONFIG)
    expect((await store.patch('u1', { vaultId: 'abcdef012345', folder: 'Chat' })).folder).toBe('Chat')
    await mkdir(join(dir, 'whatsapp', 'config'), { recursive: true })
    await writeFile(join(dir, 'whatsapp', 'config', 'u2.json'), JSON.stringify({ folder: '../x', vaultId: 'abcdef012345' }))
    expect(await new WhatsAppConfigStore(dir, logger).get('u2')).toEqual({ ...DEFAULT_WHATSAPP_CONFIG, vaultId: 'abcdef012345' })
  })

  it('takes a deleted vault away from its users and removes an owner', async () => {
    const store = new WhatsAppConfigStore(dir, logger)
    await store.patch('u1', { vaultId: 'abcdef012345' })
    await store.patch('u2', { vaultId: 'bbbbbbbbbbbb' })
    expect(await store.clearVault('abcdef012345')).toBe(1)
    expect((await store.get('u1')).vaultId).toBeNull()
    expect((await store.get('u2')).vaultId).toBe('bbbbbbbbbbbb')
    await store.removeOwner('u2')
    expect(await store.listOwnerIds()).toEqual(['u1'])
  })
})
