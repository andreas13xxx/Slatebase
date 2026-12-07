// Revocation vs. concurrent "last used" writes (McpTokenService + TokenStore).
//
// recordUsage runs on every MCP request. It used to read the record and write it back later;
// a revocation landing in between was overwritten with the old record (revokedAt: null), and
// the next start-up (loadIndex) made the revoked token valid again.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { TokenStore } from './token-store.js'
import { McpTokenService } from './token-service.js'
import type { McpConfig } from './types.js'
import { McpAuthenticationError } from './errors.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const config = { maxTokensPerUser: 10 } as McpConfig
/** Enough attempts that an unsynchronized read-modify-write loses at least once. */
const ATTEMPTS = 20

/** Lets the fire-and-forget usage writes finish. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300))

describe('MCP token revocation under concurrent usage', () => {
  let dir: string
  let store: TokenStore
  let service: McpTokenService

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'slatebase-token-race-'))
    store = new TokenStore(dir, logger)
    await store.loadIndex()
    service = new McpTokenService(store, config, logger)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  /** A fresh process: new store + service that only know what is on disk. */
  async function restart(): Promise<McpTokenService> {
    const fresh = new TokenStore(dir, logger)
    await fresh.loadIndex()
    return new McpTokenService(fresh, config, logger)
  }

  it('keeps a token revoked after restart when revoke and recordUsage run in parallel', async () => {
    const tokens = await Promise.all(
      Array.from({ length: ATTEMPTS }, (_, i) => service.createToken(`u${i}`, 'client', 30)),
    )

    // Revoke first, usage right behind it: the usage read can then see the record before the
    // revocation is written, and its write lands last.
    await Promise.all(tokens.map(async (t, i) => {
      const revoked = service.revokeToken(`u${i}`, t.tokenId)
      service.recordUsage(t.tokenId)
      await revoked
    }))
    await settle()

    for (const t of tokens) {
      expect((await store.findById(t.tokenId))?.revokedAt).not.toBeNull()
    }
    const after = await restart()
    for (const t of tokens) {
      await expect(after.validateToken(t.token)).rejects.toBeInstanceOf(McpAuthenticationError)
    }
  })

  it('keeps all tokens of a suspended user revoked after restart', async () => {
    // invalidateAllForUser first reads the user's token list; the usage request is fired right
    // after that read, so both then read the record and the usage write lands last.
    const hooked = new (class extends TokenStore {
      override async getTokenIdsForUser(userId: string): Promise<string[]> {
        const ids = await super.getTokenIdsForUser(userId)
        for (const id of ids) setImmediate(() => service.recordUsage(id))
        return ids
      }
    })(dir, logger)
    await hooked.loadIndex()
    service = new McpTokenService(hooked, config, logger)
    const tokens = await Promise.all(
      Array.from({ length: ATTEMPTS }, (_, i) => service.createToken(`s${i}`, 'client', 30)),
    )

    await Promise.all(tokens.map((_, i) => service.invalidateAllForUser(`s${i}`)))
    await settle()

    const after = await restart()
    for (const t of tokens) {
      await expect(after.validateToken(t.token)).rejects.toBeInstanceOf(McpAuthenticationError)
    }
  })

  it('still records lastUsedAt for an active token, at most once per interval', async () => {
    const t = await service.createToken('u1', 'client', 30)
    service.recordUsage(t.tokenId)
    await settle()
    const first = (await store.findById(t.tokenId))?.lastUsedAt
    expect(first).not.toBeNull()

    service.recordUsage(t.tokenId)
    await settle()
    expect((await store.findById(t.tokenId))?.lastUsedAt).toBe(first)

    const after = await restart()
    await expect(after.validateToken(t.token)).resolves.toMatchObject({ tokenId: t.tokenId })
  })
})
