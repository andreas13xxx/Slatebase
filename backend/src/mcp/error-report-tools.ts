// MCP tools for reading error reports (admin only, read only)

import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { IErrorReportService } from '../error-report/index.js'
import type { ToolHandlerDeps } from './tool-handlers.js'
import { MCP_ERROR_ACCESS_DENIED } from './error-codes.js'
import { mcpToolError, mcpToolSuccess } from './tool-results.js'

/** What the error report tools need besides the shared tool dependencies. */
export interface ErrorReportToolDeps {
  service: IErrorReportService
  /** True when the token's user has the admin role. */
  isAdmin(userId: string): Promise<boolean>
}

const FINGERPRINT = /^[0-9a-f]{12}$/

/**
 * Registers `list_error_reports` and `get_error_report`. Both only read, and both refuse anyone who is
 * not an admin: the reports hold stack traces and user ids of the whole server.
 */
export function registerErrorReportTools(server: McpServer, deps: ToolHandlerDeps, reports: ErrorReportToolDeps): void {
  server.tool(
    'list_error_reports',
    'List the error fingerprints the server collected from browsers and from its own log (admin only). Most frequent first; each entry has a count, first/last seen, the app versions it appeared in and one sample. Use get_error_report for stack traces.',
    {
      days: z.number().int().min(1).max(90).optional().default(7).describe('Look back this many days.'),
      sinceVersion: z.string().max(64).optional().describe('Only errors that appeared in a version newer than this one (e.g. "1.42.0").'),
      includeResolved: z.boolean().optional().default(false).describe('Also return errors marked as fixed.'),
      limit: z.number().int().min(1).max(100).optional().default(30),
    },
    async (args) => {
      try {
        if (!(await reports.isAdmin(deps.getUserId()))) return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        const items = await reports.service.summarize({
          days: args.days,
          sinceVersion: args.sinceVersion,
          includeResolved: args.includeResolved,
          limit: args.limit,
        })
        return mcpToolSuccess({ items })
      } catch (error) {
        deps.logger.error('list_error_reports failed', { error: error instanceof Error ? error.message : String(error) })
        throw error
      }
    },
  )

  server.tool(
    'get_error_report',
    'Return up to 5 stored lines (with stack traces) of one error fingerprint from list_error_reports (admin only).',
    {
      fingerprint: z.string().regex(FINGERPRINT, 'fingerprint must be 12 hex characters'),
      days: z.number().int().min(1).max(90).optional().default(14),
      limit: z.number().int().min(1).max(5).optional().default(5),
    },
    async (args) => {
      try {
        if (!(await reports.isAdmin(deps.getUserId()))) return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        const items = await reports.service.samples(args.fingerprint, args.days, args.limit)
        return mcpToolSuccess({ items })
      } catch (error) {
        deps.logger.error('get_error_report failed', { error: error instanceof Error ? error.message : String(error) })
        throw error
      }
    },
  )
}
