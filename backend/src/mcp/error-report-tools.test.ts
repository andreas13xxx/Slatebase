import { describe, expect, it, vi } from 'vitest'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { registerErrorReportTools } from './error-report-tools.js'
import type { IErrorReportService } from '../error-report/index.js'
import type { ToolHandlerDeps } from './tool-handlers.js'

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function setup(admin: boolean) {
  const handlers = new Map<string, Handler>()
  const server = { tool: vi.fn((...args: unknown[]) => { handlers.set(args[0] as string, args[args.length - 1] as Handler) }) }
  const service = {
    summarize: vi.fn().mockResolvedValue([{ fp: 'aaaaaaaaaaaa' }]),
    samples: vi.fn().mockResolvedValue([{ message: 'm' }]),
  } as unknown as IErrorReportService
  const deps = { getUserId: () => 'u1', logger: { error: vi.fn() } } as unknown as ToolHandlerDeps
  registerErrorReportTools(server as never, deps, { service, isAdmin: async () => admin })
  return { handlers, service }
}

describe('error report MCP tools', () => {
  it('registers exactly the two read tools', () => {
    expect([...setup(true).handlers.keys()].sort()).toEqual(['get_error_report', 'list_error_reports'])
  })

  it('refuses a user who is not an admin', async () => {
    const { handlers, service } = setup(false)
    for (const name of ['list_error_reports', 'get_error_report']) {
      const result = await (handlers.get(name) as Handler)({ days: 7, limit: 5, includeResolved: false, fingerprint: 'aaaaaaaaaaaa' })
      expect(result.isError).toBe(true)
    }
    expect(service.summarize).not.toHaveBeenCalled()
    expect(service.samples).not.toHaveBeenCalled()
  })

  it('lists reports for an admin', async () => {
    const { handlers, service } = setup(true)
    const result = await (handlers.get('list_error_reports') as Handler)({ days: 3, sinceVersion: '1.0.0', includeResolved: true, limit: 10 })
    expect(result.isError).toBeUndefined()
    expect(service.summarize).toHaveBeenCalledWith({ days: 3, sinceVersion: '1.0.0', includeResolved: true, limit: 10 })
    expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual({ items: [{ fp: 'aaaaaaaaaaaa' }] })
  })

  it('returns samples for an admin', async () => {
    const { handlers, service } = setup(true)
    await (handlers.get('get_error_report') as Handler)({ fingerprint: 'aaaaaaaaaaaa', days: 14, limit: 5 })
    expect(service.samples).toHaveBeenCalledWith('aaaaaaaaaaaa', 14, 5)
  })
})
