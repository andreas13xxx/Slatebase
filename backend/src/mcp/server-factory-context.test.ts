// McpServerFactory — identity and scope are bound per created server, not process-wide.
//
// `index.ts` used to keep the calling user in one module-level variable that every request
// overwrote; two sessions of different users could then act as the same user.

import { describe, it, expect, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import type { McpConfig } from './config.js'
import type { ToolHandlerDeps } from './tool-handlers.js'

const registered: ToolHandlerDeps[] = []
vi.mock('./tool-handlers.js', () => ({
  registerToolHandlers: (_server: unknown, deps: ToolHandlerDeps) => {
    registered.push(deps)
  },
}))

import { McpServerFactory } from './server-factory.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

describe('McpServerFactory.createServer(context)', () => {
  it('gives each server its own user and scope, and leaves the default intact', () => {
    registered.length = 0
    const factory = new McpServerFactory({
      handlers: { register: vi.fn() } as never,
      toolHandlerDeps: {
        vaultService: {} as never,
        vaultAccessControl: {} as never,
        logger,
        mcpConfig: {} as McpConfig,
        getUserId: () => 'global-default',
      },
      logger,
    })

    factory.createServer({ userId: 'alice', tokenId: 'g1', tokenName: 'Claude', scope: ['mcp:read'] })
    factory.createServer({ userId: 'bob', tokenId: 't2', tokenName: 'manual' })
    factory.createServer()

    expect(registered.map((d) => d.getUserId())).toEqual(['alice', 'bob', 'global-default'])
    expect(registered[0]!.getScope?.()).toEqual(['mcp:read'])
    expect(registered[1]!.getScope?.()).toBeUndefined()
    expect(registered[2]!.getScope).toBeUndefined()
  })
})
