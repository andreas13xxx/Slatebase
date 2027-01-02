import { describe, it, expect, vi, afterEach } from 'vitest'
import { createServer, request } from 'node:http'
import type { Server } from 'node:http'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { createRawRequestHandler, parseCookieHeader } from './raw-request-handler.js'
import type { RawRequestHandlerDeps } from './raw-request-handler.js'
import type { ILogger } from '../logger/index.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

let server: Server | undefined
afterEach(() => { server?.close(); server = undefined })

function deps(overrides: Partial<RawRequestHandlerDeps> = {}): RawRequestHandlerDeps {
  return {
    getMcpHandler: () => null,
    sseTicketStore: { redeem: () => ({ valid: false }) },
    authService: { validateSession: vi.fn().mockResolvedValue(null) },
    connectionManager: { register: vi.fn().mockReturnValue('c1'), remove: vi.fn() },
    presenceService: { getVisibleOnlineUsers: vi.fn().mockResolvedValue([]) },
    eventBus: { nextEventId: () => '1', getEventsSince: () => [] },
    fallback: (_req, res) => { res.writeHead(200); res.end('hono') },
    logger,
    ...overrides,
  }
}

async function get(handlerDeps: RawRequestHandlerDeps, options: { path: string; headers?: Record<string, string> }): Promise<{ status: number; body: string }> {
  const unhandled = vi.fn()
  process.on('unhandledRejection', unhandled)
  server = createServer(createRawRequestHandler(handlerDeps))
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: options.path, headers: options.headers }, (res) => {
      let body = ''
      res.on('data', (chunk) => { body += String(chunk) })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
    })
    req.on('error', reject)
    req.end()
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  process.off('unhandledRejection', unhandled)
  expect(unhandled).not.toHaveBeenCalled()
  return result
}

describe('parseCookieHeader', () => {
  it('keeps a value that is not valid percent-encoding instead of throwing', () => {
    expect(parseCookieHeader('a=%; b=x%20y')).toEqual({ a: '%', b: 'x y' })
  })
})

describe('createRawRequestHandler', () => {
  it('answers 401, not a crash, for a malformed cookie on the SSE endpoint', async () => {
    const res = await get(deps(), { path: '/api/v1/events', headers: { cookie: 'slatebase_session=%E0%A4%A' } })
    expect(res.status).toBe(401)
  })

  it('does not throw for a request target like // (the URL constructor rejects it)', async () => {
    const res = await get(deps(), { path: '//' })
    expect(res.status).toBe(200)
    expect(res.body).toBe('hono')
  })

  it('does not parse the Host header', async () => {
    const res = await get(deps(), { path: '/api/v1/events', headers: { host: '[' } })
    expect(res.status).toBe(401)
  })

  it('answers 500 when session validation fails, and does not reject', async () => {
    const res = await get(
      deps({ authService: { validateSession: vi.fn().mockRejectedValue(new Error('disk')) } }),
      { path: '/api/v1/events', headers: { authorization: 'Bearer t' } },
    )
    expect(res.status).toBe(500)
  })

  it('removes the connection when the client leaves, even while presence:init is still loading', async () => {
    const remove = vi.fn()
    let release: (value: unknown[]) => void = () => undefined
    const presence = new Promise<unknown[]>((resolve) => { release = resolve })
    const handlerDeps = deps({
      authService: { validateSession: vi.fn().mockResolvedValue({ userId: 'u1' }) },
      connectionManager: { register: vi.fn().mockReturnValue('c1'), remove },
      presenceService: { getVisibleOnlineUsers: () => presence },
    })
    server = createServer(createRawRequestHandler(handlerDeps))
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const port = (server.address() as AddressInfo).port
    // Headers are only sent with the first write, so a raw socket is the one client that can leave first.
    const socket = connect(port, '127.0.0.1')
    socket.write('GET /api/v1/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer t\r\n\r\n')
    await vi.waitFor(() => expect(handlerDeps.connectionManager.register).toHaveBeenCalled())
    socket.destroy()
    await new Promise((resolve) => setTimeout(resolve, 50))
    release([])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(remove).toHaveBeenCalledWith('c1')
  })
})
