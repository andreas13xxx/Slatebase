import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'

const written: string[] = []
let calls = 0
vi.mock('../shared/json-file-store.js', async () => {
  const actual = await vi.importActual<typeof import('../shared/json-file-store.js')>('../shared/json-file-store.js')
  return {
    ...actual,
    // The first write is slow: it would land after the second one unless saves run in order.
    writeJsonFileAtomic: vi.fn(async (file: string, value: unknown, mode?: number) => {
      const n = ++calls
      if (n === 1) await new Promise((resolve) => setTimeout(resolve, 80))
      written.push(JSON.stringify(value))
      await actual.writeJsonFileAtomic(file, value, mode)
    }),
  }
})

const { openEncryptedAuthState } = await import('./auth-store.js')
const logger: ILogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const keyManager: IModuleSecretKeyManager = {
  loadOrCreate: async () => {},
  encrypt: (p) => ({ iv: 'iv', ciphertext: Buffer.from(p).toString('hex') }),
  decrypt: (_i, c) => Buffer.from(c, 'hex').toString(),
}

describe('saveCreds', () => {
  it('lets the newest credentials win when saves overlap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wa-auth-order-'))
    const auth = await openEncryptedAuthState(dir, keyManager, logger)
    const creds = auth.state.creds as unknown as { marker?: string }
    creds.marker = 'old'
    const first = auth.saveCreds()
    creds.marker = 'new'
    const second = auth.saveCreds()
    await Promise.all([first, second])
    const stored = JSON.parse(await readFile(join(dir, 'creds.json'), 'utf-8')) as { ciphertext: string }
    expect(Buffer.from(stored.ciphertext, 'hex').toString()).toContain('"marker":"new"')
    await rm(dir, { recursive: true, force: true })
  })
})
