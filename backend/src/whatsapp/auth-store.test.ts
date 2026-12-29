import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { isAccountLinked, keyFileName, openEncryptedAuthState, wipeAuthState } from './auth-store.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }

/** Reversible stand-in for the real key manager: hex-encodes, so the plain text is not on disk. */
const keyManager: IModuleSecretKeyManager = {
  loadOrCreate: async () => {},
  encrypt: (plain) => ({ iv: 'iv', ciphertext: Buffer.from(plain, 'utf-8').toString('hex') }),
  decrypt: (_iv, cipher) => {
    if (cipher === 'broken') throw new Error('bad tag')
    return Buffer.from(cipher, 'hex').toString('utf-8')
  },
}

describe('keyFileName', () => {
  it('never lets an id leave its folder and hashes very long ids', () => {
    expect(keyFileName('../../etc/passwd')).not.toContain('/')
    expect(keyFileName('a/b:c')).toBe('k_a%2Fb%3Ac.json')
    expect(keyFileName('x'.repeat(500))).toMatch(/^h_[0-9a-f]{64}\.json$/)
  })
})

describe('openEncryptedAuthState', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-auth-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('starts unlinked, saves credentials encrypted and finds them again', async () => {
    const first = await openEncryptedAuthState(dir, keyManager, logger)
    expect(first.linked).toBe(false)
    expect(await isAccountLinked(dir, keyManager, logger)).toBe(false)
    await first.saveCreds()
    // written, but nobody scanned the code yet: not linked
    expect(await isAccountLinked(dir, keyManager, logger)).toBe(false)
    const onDisk = await readFile(join(dir, 'creds.json'), 'utf-8')
    expect(onDisk).not.toContain('noiseKey')
    first.state.creds.me = { id: '4915112345678:1@s.whatsapp.net' }
    await first.saveCreds()
    expect(await isAccountLinked(dir, keyManager, logger)).toBe(true)
    const second = await openEncryptedAuthState(dir, keyManager, logger)
    expect(second.linked).toBe(true)
    expect(Buffer.from(second.state.creds.noiseKey.private).equals(Buffer.from(first.state.creds.noiseKey.private))).toBe(true)
  })

  it('stores, reads, lists and deletes keys, binary values intact', async () => {
    const { state } = await openEncryptedAuthState(dir, keyManager, logger)
    const value = { public: new Uint8Array([1, 2, 3]), private: new Uint8Array([4, 5, 6]) }
    await state.keys.set({ 'pre-key': { '1': value, '2': value } })
    const got = await state.keys.get('pre-key', ['1', '9'])
    expect(Object.keys(got)).toEqual(['1'])
    expect(Buffer.from(got['1']!.private).equals(Buffer.from([4, 5, 6]))).toBe(true)
    const ids: string[] = []
    for await (const id of state.keys.listIds!('pre-key')) ids.push(id)
    expect(ids.sort()).toEqual(['1', '2'])
    await state.keys.set({ 'pre-key': { '1': null } })
    expect(Object.keys(await state.keys.get('pre-key', ['1']))).toEqual([])
    expect(await readdir(join(dir, 'keys', 'pre-key'))).toEqual(['k_2.json'])
  })

  it('refuses a key type that is not a plain name', async () => {
    const { state } = await openEncryptedAuthState(dir, keyManager, logger)
    await expect(state.keys.set({ '../x': { a: 1 } } as never)).rejects.toThrow('Unexpected WhatsApp key type')
  })

  it('treats a key that cannot be decrypted as missing and wipes everything on request', async () => {
    const { state, saveCreds } = await openEncryptedAuthState(dir, keyManager, logger)
    await saveCreds()
    await state.keys.set({ session: { a: { x: 1 } } as never })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(dir, 'keys', 'session', 'k_a.json'), JSON.stringify({ iv: 'iv', ciphertext: 'broken' }))
    expect(Object.keys(await state.keys.get('session', ['a']))).toEqual([])
    expect(await isAccountLinked(dir, { ...keyManager, decrypt: () => { throw new Error('bad key') } }, logger)).toBe(false)
    await wipeAuthState(dir)
    expect(await isAccountLinked(dir, keyManager, logger)).toBe(false)
  })
})
