// MCP write tools — OAuth scope enforcement and per-session identity
//
// A grant without `mcp:write` must not reach the write tools, even when the user would be
// allowed to write to the vault. Manually created tokens carry no scope and keep full rights.

import { describe, it, expect, vi } from 'vitest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { registerToolHandlers } from './tool-handlers.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { McpConfig } from './config.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

function createMockServer() {
  const handlers = new Map<string, (args: Record<string, unknown>) => Promise<CallToolResult>>()
  return {
    tool: vi.fn((...args: unknown[]) => {
      handlers.set(args[0] as string, args[args.length - 1] as (args: Record<string, unknown>) => Promise<CallToolResult>)
    }),
    handlers,
  }
}

function setup(scope: readonly string[] | undefined) {
  const vaultService = {
    saveFile: vi.fn().mockResolvedValue({ path: 'a.md', name: 'a.md', size: 1, etag: 'e' }),
    createDirectory: vi.fn().mockResolvedValue(undefined),
    deleteContent: vi.fn().mockResolvedValue(undefined),
    moveContent: vi.fn().mockResolvedValue({ newPath: 'b.md' }),
    renameContent: vi.fn().mockResolvedValue({ newPath: 'b.md' }),
    getVaultTree: vi.fn().mockResolvedValue({ name: '', path: '', type: 'directory', children: [] }),
  } as unknown as IVaultService
  const checkWriteAccess = vi.fn().mockResolvedValue(undefined)
  const server = createMockServer()
  registerToolHandlers(server as never, {
    vaultService,
    vaultAccessControl: { checkWriteAccess } as unknown as IVaultAccessControl,
    logger,
    mcpConfig: { maxFileSize: 1_000_000 } as McpConfig,
    getUserId: () => 'user-1',
    getScope: () => scope,
  })
  return { handlers: server.handlers, vaultService, checkWriteAccess }
}

const WRITE_CALLS: [string, Record<string, unknown>][] = [
  ['write_file', { vaultId: 'v', path: 'a.md', content: 'x' }],
  ['create_directory', { vaultId: 'v', path: 'dir' }],
  ['delete_file', { vaultId: 'v', path: 'a.md' }],
  ['move_file', { vaultId: 'v', sourcePath: 'a.md', destinationPath: 'b.md' }],
  ['rename_file', { vaultId: 'v', path: 'a.md', newName: 'b.md' }],
]

describe('OAuth scope on write tools', () => {
  it.each(WRITE_CALLS)('%s is refused for a read-only grant, before any vault access', async (tool, args) => {
    const { handlers, vaultService, checkWriteAccess } = setup(['mcp:read'])
    const result = await handlers.get(tool)!(args)
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('read-only')
    expect(checkWriteAccess).not.toHaveBeenCalled()
    for (const fn of Object.values(vaultService)) expect(fn).not.toHaveBeenCalled()
  })

  it.each(WRITE_CALLS)('%s still checks vault permission for a grant with write scope', async (tool, args) => {
    const { handlers, checkWriteAccess } = setup(['mcp:read', 'mcp:write'])
    await handlers.get(tool)!(args)
    expect(checkWriteAccess).toHaveBeenCalledWith('v', 'user-1')
  })

  it('leaves a manual token (no scope) unrestricted', async () => {
    const { handlers, checkWriteAccess } = setup(undefined)
    const result = await handlers.get('write_file')!({ vaultId: 'v', path: 'a.md', content: 'x' })
    expect(result.isError).toBeFalsy()
    expect(checkWriteAccess).toHaveBeenCalled()
  })
})
