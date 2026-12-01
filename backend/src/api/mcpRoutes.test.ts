// MCP transport — authentication challenge and OAuth token dispatch.
// Only the authentication step is exercised; requests that pass it are not forwarded to a transport.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpAuthenticationError } from '../mcp/errors.js'
import type { McpTokenContext } from '../mcp/types.js'
import { createMcpHttpHandler } from './mcpRoutes.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const META = 'https://slate.example.org/.well-known/oauth-protected-resource'

let server: Server | undefined

async function start(options: {
  manual?: (raw: string) => Promise<McpTokenContext>
  oauth?: (raw: string) => Promise<McpTokenContext>
  metadataUrl?: () => Promise<string | null>
}): Promise<string> {
  const rateLimiter = { checkLimit: vi.fn().mockReturnValue({ allowed: false, retryAfter: 7 }), recordRequest: vi.fn() }
  const handler = createMcpHttpHandler({
    tokenService: {
      validateToken: options.manual ?? (async () => { throw new McpAuthenticationError('INVALID_TOKEN') }),
      recordUsage: vi.fn(),
    } as never,
    rateLimiter: rateLimiter as never,
    serverFactory: { createServer: vi.fn() } as never,
    logger: logger as never,
    allowedOrigins: [],
    ...(options.oauth ? { validateOAuthToken: options.oauth } : {}),
    ...(options.metadataUrl ? { getResourceMetadataUrl: options.metadataUrl } : {}),
  })!
  server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

afterEach(async () => {
  if (server !== undefined) await new Promise((resolve) => server!.close(resolve))
  server = undefined
})

describe('MCP 401 challenge', () => {
  it('points at the protected-resource metadata when OAuth is available', async () => {
    const base = await start({ metadataUrl: async () => META })
    const res = await fetch(base, { method: 'POST' })
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toBe(`Bearer resource_metadata="${META}", scope="mcp:read mcp:write"`)
  })

  it('sends a plain Bearer challenge while OAuth is unavailable or the lookup fails', async () => {
    const off = await start({ metadataUrl: async () => null })
    expect((await fetch(off, { method: 'POST' })).headers.get('WWW-Authenticate')).toBe('Bearer')
    await new Promise((resolve) => server!.close(resolve))
    const broken = await start({ metadataUrl: async () => { throw new Error('boom') } })
    const res = await fetch(broken, { method: 'POST' })
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer')
  })

  it('also challenges an invalid token, not only a missing one', async () => {
    const base = await start({ metadataUrl: async () => META })
    const res = await fetch(base, { method: 'POST', headers: { Authorization: 'Bearer deadbeef' } })
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('resource_metadata=')
  })
})

describe('MCP token dispatch', () => {
  const ctx: McpTokenContext = { userId: 'u1', tokenId: 'grant-1', tokenName: 'Claude', scope: ['mcp:read'] }

  it('sends slo_ tokens to the OAuth validator and everything else to the manual one', async () => {
    const oauth = vi.fn().mockResolvedValue(ctx)
    const manual = vi.fn().mockResolvedValue({ userId: 'u1', tokenId: 'm1', tokenName: 'manual' })
    const base = await start({ oauth, manual })
    // The mocked rate limiter answers 429 once authentication succeeded.
    expect((await fetch(base, { method: 'POST', headers: { Authorization: 'Bearer slo_abc' } })).status).toBe(429)
    expect((await fetch(base, { method: 'POST', headers: { Authorization: 'Bearer abcdef0123' } })).status).toBe(429)
    expect(oauth).toHaveBeenCalledWith('slo_abc')
    expect(manual).toHaveBeenCalledWith('abcdef0123')
    expect(manual).not.toHaveBeenCalledWith('slo_abc')
  })

  it('never lets an slo_ token fall through to the manual validator', async () => {
    const manual = vi.fn().mockResolvedValue(ctx)
    const base = await start({ manual }) // no OAuth validator wired
    expect((await fetch(base, { method: 'POST', headers: { Authorization: 'Bearer slo_abc' } })).status).toBe(401)
    expect(manual).not.toHaveBeenCalled()
  })

  it('answers 401 for a revoked OAuth token', async () => {
    const base = await start({ oauth: async () => { throw new McpAuthenticationError('TOKEN_REVOKED') } })
    expect((await fetch(base, { method: 'POST', headers: { Authorization: 'Bearer slo_abc' } })).status).toBe(401)
  })
})
