// MCP transport — authentication challenge and OAuth token dispatch.
// The auth tests stop at the rate limiter; the body-limit tests run a real McpServer behind the handler.

import { createServer, request as httpRequest } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { McpAuthenticationError } from '../mcp/errors.js'
import type { McpTokenContext } from '../mcp/types.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { createMcpHttpHandler, mcpBodyLimit } from './mcpRoutes.js'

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
    maxBodyBytes: 1024 * 1024,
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

describe('MCP body limit', () => {
  const ctx: McpTokenContext = { userId: 'u1', tokenId: 't1', tokenName: 'manual' }
  const MAX_FILE = 64 * 1024
  const limit = mcpBodyLimit(MAX_FILE)
  const ACCEPT = 'application/json, text/event-stream'

  /** Starts the handler with a real McpServer that has one `write_file` tool reporting what it got. */
  async function startReal(): Promise<{ base: string; createServer: ReturnType<typeof vi.fn>; received: string[] }> {
    const received: string[] = []
    const createServerFn = vi.fn(() => {
      const mcp = new McpServer({ name: 't', version: '1' })
      mcp.tool('write_file', { content: z.string() }, async ({ content }) => {
        received.push(content)
        return { content: [{ type: 'text' as const, text: `ok ${content.length}` }] }
      })
      return mcp
    })
    const handler = createMcpHttpHandler({
      tokenService: { validateToken: async () => ctx, recordUsage: vi.fn() } as never,
      rateLimiter: { checkLimit: () => ({ allowed: true, retryAfter: 0 }), recordRequest: vi.fn() } as never,
      serverFactory: { createServer: createServerFn } as never,
      logger: logger as never,
      allowedOrigins: [],
      maxBodyBytes: limit,
    })!
    server = createServer((req, res) => { void handler(req, res) })
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, createServer: createServerFn, received }
  }

  const headers = { Authorization: 'Bearer abc', 'Content-Type': 'application/json', Accept: ACCEPT }

  it('answers 413 for a declared Content-Length over the limit, before any server is built', async () => {
    const { base, createServer: factory } = await startReal()
    const res = await fetch(base, { method: 'POST', headers, body: 'x'.repeat(limit + 1) })
    expect(res.status).toBe(413)
    expect(factory).not.toHaveBeenCalled()
  })

  it('stops reading a chunked body once it passes the limit', async () => {
    const { base, createServer: factory } = await startReal()
    const url = new URL(base)
    const status = await new Promise<number | string>((resolve) => {
      const req = httpRequest({ host: url.hostname, port: url.port, method: 'POST', headers }, (res) => resolve(res.statusCode ?? 0))
      // The server may close the socket right after its 413, so the client's write can fail with
      // EPIPE/ECONNRESET before the response is read. Give the response a moment to win the race.
      req.on('error', (err) => setTimeout(() => resolve(String(err)), 100))
      const chunk = 'x'.repeat(64 * 1024)
      let sent = 0
      const pump = (): void => {
        // Ten times the limit: without the cap the server would buffer all of it.
        while (sent < limit * 10) {
          sent += chunk.length
          if (!req.write(chunk)) { req.once('drain', pump); return }
        }
        req.end()
      }
      pump()
    })
    // Either the 413 arrived, or the server cut the connection off before we saw it: both mean it stopped reading.
    expect([413, 'Error: write EPIPE', 'Error: read ECONNRESET', 'Error: write ECONNRESET']).toContain(status)
    expect(factory).not.toHaveBeenCalled()
  })

  it('still accepts a base64 write_file of the largest allowed file', async () => {
    const { base, received } = await startReal()
    const init = await fetch(base, {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'c', version: '1' } } }),
    })
    expect(init.status).toBe(200)
    await init.text()
    const sessionId = init.headers.get('mcp-session-id')!
    const sessionHeaders = { ...headers, 'mcp-session-id': sessionId, 'mcp-protocol-version': '2025-03-26' }
    await (await fetch(base, { method: 'POST', headers: sessionHeaders, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) })).text()

    const content = Buffer.alloc(MAX_FILE, 0xab).toString('base64')
    const call = await fetch(base, {
      method: 'POST',
      headers: sessionHeaders,
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'write_file', arguments: { content } } }),
    })
    expect(call.status).toBe(200)
    expect(await call.text()).toContain(`ok ${content.length}`)
    expect(received).toEqual([content])
  })
})
