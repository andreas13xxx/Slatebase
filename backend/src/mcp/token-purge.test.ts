// Unit tests for removing invalid MCP tokens (McpTokenService.purgeInvalid/removeInvalidToken + TokenStore.deleteRecord)

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { TokenStore } from './token-store.js'
import { McpTokenService } from './token-service.js'
import type { McpConfig } from './types.js'

function createMockLogger(): ILogger {
  return { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
}

const config = { maxTokensPerUser: 10 } as McpConfig

describe('McpTokenService invalid-token removal', () => {
  let dir: string
  let store: TokenStore
  let service: McpTokenService

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'slatebase-token-purge-'))
    store = new TokenStore(dir, createMockLogger())
    await store.loadIndex()
    service = new McpTokenService(store, config, createMockLogger())
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  /** Moves a token's expiry into the past, as if its lifetime had run out. */
  async function expire(tokenId: string): Promise<void> {
    const record = await store.findById(tokenId)
    if (record === null) throw new Error('missing record')
    await store.update({ ...record, expiresAt: new Date(Date.now() - 1000).toISOString() })
  }

  it('removes revoked tokens and keeps active ones', async () => {
    const keep = await service.createToken('u1', 'keep', 30)
    const gone = await service.createToken('u1', 'gone', 30)
    await service.revokeToken('u1', gone.tokenId)

    expect(await service.purgeInvalid('u1')).toBe(1)

    const list = await service.listTokens('u1')
    expect(list.map(t => t.tokenId)).toEqual([keep.tokenId])
    expect(await store.findById(gone.tokenId)).toBeNull()
    await expect(access(join(dir, 'mcp', 'tokens', `${gone.tokenId}.json`))).rejects.toThrow()
    expect(await store.getTokenIdsForUser('u1')).toEqual([keep.tokenId])
  })

  it('removes expired tokens as well', async () => {
    const keep = await service.createToken('u1', 'keep', 30)
    const old = await service.createToken('u1', 'old', 30)
    await expire(old.tokenId)

    expect(await service.purgeInvalid('u1')).toBe(1)
    expect((await service.listTokens('u1')).map(t => t.tokenId)).toEqual([keep.tokenId])
  })

  it('returns 0 and changes nothing when every token is active', async () => {
    const keep = await service.createToken('u1', 'keep', 30)
    expect(await service.purgeInvalid('u1')).toBe(0)
    expect((await service.listTokens('u1')).map(t => t.tokenId)).toEqual([keep.tokenId])
  })

  it('does not touch the invalid tokens of another user', async () => {
    const other = await service.createToken('u2', 'other', 30)
    await service.revokeToken('u2', other.tokenId)

    expect(await service.purgeInvalid('u1')).toBe(0)
    expect(await service.listTokens('u2')).toHaveLength(1)
  })

  it('lets a revoked token stay invalid after removal', async () => {
    const t = await service.createToken('u1', 'x', 30)
    await service.revokeToken('u1', t.tokenId)
    await service.purgeInvalid('u1')
    await expect(service.validateToken(t.token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
  })

  it('removes a single revoked or expired token', async () => {
    const revoked = await service.createToken('u1', 'r', 30)
    const expired = await service.createToken('u1', 'e', 30)
    const keep = await service.createToken('u1', 'k', 30)
    await service.revokeToken('u1', revoked.tokenId)
    await expire(expired.tokenId)

    await service.removeInvalidToken('u1', revoked.tokenId)
    await service.removeInvalidToken('u1', expired.tokenId)

    expect((await service.listTokens('u1')).map(t => t.tokenId)).toEqual([keep.tokenId])
  })

  it('refuses to remove an active token', async () => {
    const active = await service.createToken('u1', 'a', 30)
    await expect(service.removeInvalidToken('u1', active.tokenId))
      .rejects.toMatchObject({ code: 'TOKEN_STILL_ACTIVE' })
    expect(await service.listTokens('u1')).toHaveLength(1)
  })

  it('treats a foreign or unknown token as not found', async () => {
    const other = await service.createToken('u2', 'o', 30)
    await service.revokeToken('u2', other.tokenId)
    await expect(service.removeInvalidToken('u1', other.tokenId)).rejects.toThrow('not found')
    await expect(service.removeInvalidToken('u1', 'nope')).rejects.toThrow('not found')
  })
})
