// Unit tests for removing revoked MCP tokens (McpTokenService.purgeRevoked + TokenStore.deleteRecord)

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

describe('McpTokenService.purgeRevoked', () => {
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

  it('removes revoked tokens and keeps active ones', async () => {
    const keep = await service.createToken('u1', 'keep', 30)
    const gone = await service.createToken('u1', 'gone', 30)
    await service.revokeToken('u1', gone.tokenId)

    expect(await service.purgeRevoked('u1')).toBe(1)

    const list = await service.listTokens('u1')
    expect(list.map(t => t.tokenId)).toEqual([keep.tokenId])
    expect(await store.findById(gone.tokenId)).toBeNull()
    await expect(access(join(dir, 'mcp', 'tokens', `${gone.tokenId}.json`))).rejects.toThrow()
    expect(await store.getTokenIdsForUser('u1')).toEqual([keep.tokenId])
  })

  it('returns 0 and changes nothing when no token is revoked', async () => {
    const keep = await service.createToken('u1', 'keep', 30)
    expect(await service.purgeRevoked('u1')).toBe(0)
    expect((await service.listTokens('u1')).map(t => t.tokenId)).toEqual([keep.tokenId])
  })

  it('does not touch the revoked tokens of another user', async () => {
    const other = await service.createToken('u2', 'other', 30)
    await service.revokeToken('u2', other.tokenId)

    expect(await service.purgeRevoked('u1')).toBe(0)
    expect(await service.listTokens('u2')).toHaveLength(1)
  })

  it('lets a revoked token stay invalid after removal', async () => {
    const t = await service.createToken('u1', 'x', 30)
    await service.revokeToken('u1', t.tokenId)
    await service.purgeRevoked('u1')
    await expect(service.validateToken(t.token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
  })
})
