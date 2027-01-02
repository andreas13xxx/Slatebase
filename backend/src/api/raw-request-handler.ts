// The node:http entry point in front of Hono: MCP transport and the SSE stream are answered here
// (Hono's response handling breaks both); everything else goes to Hono.
//
// Nothing in this file may throw out of the request callback: an async callback that rejects is an
// unhandledRejection, and index.ts turns that into a process shutdown. A malformed Cookie or request
// target from an anonymous client must answer 400, not stop the server for everyone.

import type { IncomingMessage, ServerResponse } from 'node:http'
import { SESSION_COOKIE_NAME } from '../auth/cookies.js'
import { ConnectionLimitError } from '../realtime/index.js'
import type { SseEvent } from '../realtime/index.js'
import type { ILogger } from '../logger/index.js'

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void

export interface RawRequestHandlerDeps {
  /** The MCP transport handler, or null while the feature is off. */
  getMcpHandler: () => NodeHandler | null
  sseTicketStore: { redeem: (ticket: string) => { valid: boolean; userId?: string } }
  authService: { validateSession: (token: string) => Promise<{ userId: string } | null | undefined> }
  connectionManager: {
    register: (userId: string, res: ServerResponse, lastEventId?: string) => string
    remove: (connectionId: string) => void
  }
  presenceService: { getVisibleOnlineUsers: (userId: string) => Promise<unknown> }
  eventBus: { nextEventId: () => string; getEventsSince: (userId: string, lastEventId: string) => SseEvent[] }
  /** Hono's request listener. */
  fallback: NodeHandler
  logger: ILogger
}

/**
 * Parses a raw `Cookie` header into a name → value map. A value that is not valid percent-encoding is
 * kept as it is (browsers and proxies send such cookies; `decodeURIComponent` would throw).
 */
export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (header === undefined) return cookies
  for (const pair of header.split(';')) {
    const separatorIndex = pair.indexOf('=')
    if (separatorIndex === -1) continue
    const name = pair.slice(0, separatorIndex).trim()
    const value = pair.slice(separatorIndex + 1).trim()
    if (name.length === 0) continue
    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }
  return cookies
}

function sendJson(res: ServerResponse, status: number, code: string, message: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  res.end(JSON.stringify({ code, message, timestamp: new Date().toISOString() }))
}

/** Path and query of a request target without the `URL` constructor, which throws for targets like `//`. */
function splitTarget(target: string | undefined): { pathname: string; search: URLSearchParams } {
  const raw = target ?? ''
  const queryAt = raw.indexOf('?')
  return queryAt === -1
    ? { pathname: raw, search: new URLSearchParams() }
    : { pathname: raw.slice(0, queryAt), search: new URLSearchParams(raw.slice(queryAt + 1)) }
}

async function handleSse(deps: RawRequestHandlerDeps, req: IncomingMessage, res: ServerResponse, search: URLSearchParams): Promise<void> {
  const { sseTicketStore, authService, connectionManager, presenceService, eventBus, logger } = deps
  let userId: string

  const ticket = search.get('ticket')
  if (ticket) {
    const result = sseTicketStore.redeem(ticket)
    if (!result.valid || !result.userId) {
      sendJson(res, 401, 'INVALID_TICKET', 'SSE ticket is invalid or expired')
      return
    }
    userId = result.userId
  } else {
    // Authorization header or the HttpOnly session cookie (raw node:http: no hono/cookie helper here).
    const authHeader = req.headers['authorization']
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined
    const sessionToken = bearerToken ?? parseCookieHeader(req.headers['cookie'])[SESSION_COOKIE_NAME]
    if (!sessionToken) {
      sendJson(res, 401, 'UNAUTHORIZED', 'Missing authentication')
      return
    }
    const session = await authService.validateSession(sessionToken)
    if (!session) {
      sendJson(res, 401, 'UNAUTHORIZED', 'Invalid or expired token')
      return
    }
    userId = session.userId
  }

  const lastEventId = req.headers['last-event-id'] as string | undefined

  let connectionId: string
  try {
    connectionId = connectionManager.register(userId, res, lastEventId)
  } catch (error) {
    if (error instanceof ConnectionLimitError) {
      sendJson(res, 503, error.code, error.message, { 'Retry-After': '30' })
      return
    }
    throw error
  }
  // Right after register: a client that leaves during the awaits below must still be removed.
  res.on('close', () => {
    logger.debug('SSE connection closed', { connectionId, userId })
    connectionManager.remove(connectionId)
  })

  logger.info('SSE connection established', { connectionId, userId })
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  })

  try {
    const visibleUsers = await presenceService.getVisibleOnlineUsers(userId)
    const initEvent: SseEvent = {
      type: 'presence:init',
      id: eventBus.nextEventId(),
      data: { type: 'presence:init', payload: { onlineUsers: visibleUsers }, timestamp: new Date().toISOString() },
      timestamp: new Date().toISOString(),
    }
    res.write(`event: ${initEvent.type}\nid: ${initEvent.id}\ndata: ${JSON.stringify(initEvent.data)}\n\n`)
  } catch (err) {
    logger.error('Failed to send presence:init', { connectionId, userId, error: String(err) })
  }

  if (lastEventId) {
    try {
      for (const event of eventBus.getEventsSince(userId, lastEventId)) {
        res.write(`event: ${event.type}\nid: ${event.id}\ndata: ${JSON.stringify(event.data)}\n\n`)
      }
    } catch (err) {
      logger.error('Failed to replay events', { connectionId, userId, error: String(err) })
    }
  }
  // No res.end(): the stream stays open.
}

/** The request listener for `http.createServer`. Never rejects. */
export function createRawRequestHandler(deps: RawRequestHandlerDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { logger } = deps
  return async (req, res) => {
    try {
      const mcpHandler = deps.getMcpHandler()
      if (req.url === '/api/v1/mcp' && mcpHandler !== null) {
        await mcpHandler(req, res)
        return
      }
      const { pathname, search } = splitTarget(req.url)
      if (pathname === '/api/v1/events' && req.method === 'GET') {
        await handleSse(deps, req, res, search)
        return
      }
      await deps.fallback(req, res)
    } catch (error) {
      logger.error('Request handler failed', {
        method: req.method,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      })
      if (!res.headersSent) sendJson(res, 500, 'INTERNAL_ERROR', 'Internal server error')
      else res.destroy()
    }
  }
}
