// MCP transport end to end: resources through the real handler, session cap / idle / revocation
// sweep, and the per-message rate limit for JSON-RPC batches.

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { IVaultReader } from '../vault/index.js'
import type { ILogger } from '../logger/index.js'
import type { McpConfig } from '../mcp/config.js'
import { McpHandlers } from '../mcp/handlers.js'
import { McpServerFactory } from '../mcp/server-factory.js'
import { McpRateLimiter } from '../mcp/rate-limiter.js'
import type { McpTokenContext } from '../mcp/types.js'
import { createMcpHttpHandler, MAX_SESSIONS_PER_TOKEN, SESSION_IDLE_MS } from './mcpRoutes.js'
import type { McpHttpHandler } from './mcpRoutes.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
const PROTOCOL = '2025-03-26'
const ALICE: McpTokenContext = { userId: 'alice', tokenId: 'tok-alice', tokenName: 'manual' }

let server: Server | undefined
let handler: McpHttpHandler | undefined
let vaultDir: string

beforeEach(async () => {
  vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'slatebase-mcp-sessions-'))
  await fs.writeFile(path.join(vaultDir, 'Note.md'), 'hello from the vault', 'utf-8')
})

afterEach(async () => {
  handler?.destroy()
  handler = undefined
  if (server !== undefined) await new Promise((resolve) => server!.close(resolve))
  server = undefined
  await fs.rm(vaultDir, { recursive: true, force: true })
})

interface Setup {
  base: string
  getVaultList: ReturnType<typeof vi.fn>
  clock: { now: number }
  tokenActive: { value: boolean }
}

/** Starts the real handler with the real server factory and resource handlers over mocked services. */
async function start(rateLimit = 1000): Promise<Setup> {
  const getVaultList = vi.fn(async () => [{ id: 'v1', name: 'Vault One' }])
  const vaultService = {
    getVaultList,
    resolveFilePath: vi.fn((_id: string, p: string) => path.join(vaultDir, p)),
  } as unknown as IVaultService
  const vaultAccessControl = { checkReadAccess: vi.fn().mockResolvedValue(undefined) } as unknown as IVaultAccessControl
  const mcpConfig = { maxFileSize: 1024 * 1024 } as McpConfig
  const factory = new McpServerFactory({
    handlers: new McpHandlers({ vaultService, vaultAccessControl, vaultReader: {} as IVaultReader, logger, mcpConfig }),
    toolHandlerDeps: { vaultService, vaultAccessControl, logger, mcpConfig },
    logger,
  })
  const clock = { now: 1_000_000 }
  const tokenActive = { value: true }
  handler = createMcpHttpHandler({
    tokenService: { validateToken: async () => ALICE, recordUsage: vi.fn() } as never,
    rateLimiter: new McpRateLimiter(rateLimit),
    serverFactory: factory,
    logger,
    allowedOrigins: [],
    maxBodyBytes: 1024 * 1024,
    isTokenActive: async () => tokenActive.value,
    now: () => clock.now,
  })!
  server = createServer((req, res) => { void handler!(req, res) })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, getVaultList, clock, tokenActive }
}

const HEADERS = { Authorization: 'Bearer abc', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }

/** JSON-RPC messages of a response, whether sent as plain JSON or as SSE events. */
async function messages(res: Response): Promise<Array<Record<string, unknown>>> {
  const text = await res.text()
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as Record<string, unknown>)
  }
  if (text === '') return []
  const parsed = JSON.parse(text) as unknown
  return (Array.isArray(parsed) ? parsed : [parsed]) as Array<Record<string, unknown>>
}

/** Opens a session (initialize + initialized) and returns a POST helper bound to it. */
async function openSession(base: string): Promise<{ id: string; post: (body: unknown) => Promise<Response> }> {
  const init = await fetch(base, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'c', version: '1' } } }),
  })
  expect(init.status).toBe(200)
  await init.text()
  const id = init.headers.get('mcp-session-id')!
  const post = (body: unknown): Promise<Response> => fetch(base, {
    method: 'POST',
    headers: { ...HEADERS, 'mcp-session-id': id, 'mcp-protocol-version': PROTOCOL },
    body: JSON.stringify(body),
  })
  await (await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).text()
  return { id, post }
}

const toolsList = (id: number): Record<string, unknown> => ({ jsonrpc: '2.0', id, method: 'tools/list' })

describe('MCP resources over the real HTTP handler', () => {
  it('lists and reads vault resources as the session user', async () => {
    const { base, getVaultList } = await start()
    const { post } = await openSession(base)

    const [list] = await messages(await post({ jsonrpc: '2.0', id: 1, method: 'resources/list' }))
    expect(list?.['error']).toBeUndefined()
    expect(JSON.stringify(list?.['result'])).toContain('vault://v1/')
    expect(getVaultList).toHaveBeenCalledWith('alice')

    const [read] = await messages(await post({ jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: 'vault://v1/Note.md' } }))
    expect(read?.['error']).toBeUndefined()
    expect(JSON.stringify(read?.['result'])).toContain('hello from the vault')
  })
})

describe('MCP session lifecycle', () => {
  it('answers 404 for an unknown session ID so the client re-initializes', async () => {
    const { base } = await start()
    const res = await fetch(base, { method: 'POST', headers: { ...HEADERS, 'mcp-session-id': 'nope' }, body: JSON.stringify(toolsList(1)) })
    expect(res.status).toBe(404)
  })

  it(`keeps at most ${MAX_SESSIONS_PER_TOKEN} sessions per token and closes the least recently used`, async () => {
    const { base, clock } = await start()
    const sessions = []
    for (let i = 0; i <= MAX_SESSIONS_PER_TOKEN; i++) {
      clock.now += 1000
      sessions.push(await openSession(base))
    }
    expect((await sessions[0]!.post(toolsList(1))).status).toBe(404)
    for (const s of sessions.slice(1)) {
      const res = await s.post(toolsList(1))
      expect(res.status).toBe(200)
      await res.text()
    }
  })

  it('closes a session that saw no request for the idle timeout', async () => {
    const { base, clock } = await start()
    const idle = await openSession(base)
    clock.now += SESSION_IDLE_MS / 2
    const busy = await openSession(base)
    clock.now += SESSION_IDLE_MS / 2 + 1

    await handler!.sweepSessions()
    expect((await idle.post(toolsList(1))).status).toBe(404)
    const res = await busy.post(toolsList(1))
    expect(res.status).toBe(200)
    await res.text()
  })

  it('closes the sessions of a token that is no longer active', async () => {
    const { base, tokenActive } = await start()
    const session = await openSession(base)
    tokenActive.value = false

    await handler!.sweepSessions()
    expect((await session.post(toolsList(1))).status).toBe(404)
  })
})

describe('MCP rate limit per JSON-RPC message', () => {
  it('counts every message of a batch, not only the HTTP request', async () => {
    // initialize + initialized use 2 of 10; a batch of 5 brings it to 7; the next batch of 5 exceeds 10.
    const { base } = await start(10)
    const { post } = await openSession(base)

    const first = await post([1, 2, 3, 4, 5].map(toolsList))
    expect(first.status).toBe(200)
    await first.text()

    expect((await post([6, 7, 8, 9, 10].map(toolsList))).status).toBe(429)
  })
})
