// Markdown Contents Routes — bulk read of a vault's notes for the plugin compat layer

import type { Context, Hono } from 'hono'
import { VaultNotFoundError } from '../business/index.js'
import type { IMarkdownContentService } from '../vault-contents/index.js'
import type { ILogger } from '../logger/index.js'
import type { RouteModule } from './index.js'

/** Dependencies of {@link MarkdownContentsRouteModule}. */
export interface MarkdownContentsRouteDependencies {
  markdownContentService: IMarkdownContentService
  logger: ILogger
}

function createApiError(code: string, message: string): { code: string; message: string; timestamp: string } {
  return { code, message, timestamp: new Date().toISOString() }
}

/**
 * Registers `GET /vaults/:vaultId/markdown-contents`.
 *
 * Returns `{ files: [{ path, content }], truncated, skipped }` for every visible `.md`
 * note. Access level `read` comes from the vault authorization middleware (GET default);
 * the route takes no query or body.
 */
export class MarkdownContentsRouteModule implements RouteModule {
  private readonly service: IMarkdownContentService
  private readonly logger: ILogger

  constructor(deps: MarkdownContentsRouteDependencies) {
    this.service = deps.markdownContentService
    this.logger = deps.logger
  }

  /** Registers the route on the given router. */
  register(router: Hono): void {
    router.get('/vaults/:vaultId/markdown-contents', (c) => this.getMarkdownContents(c))
  }

  private async getMarkdownContents(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    try {
      const result = await this.service.getMarkdownContents(vaultId)
      return c.json(result, 200)
    } catch (error) {
      if (error instanceof VaultNotFoundError) {
        return c.json(createApiError('VAULT_NOT_FOUND', 'Vault not found'), 404)
      }
      this.logger.error('Markdown bulk read failed', {
        vaultId,
        error: error instanceof Error ? error.message : String(error),
      })
      return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
    }
  }
}

/** Creates the markdown contents route module. */
export function createMarkdownContentsRoutes(deps: MarkdownContentsRouteDependencies): MarkdownContentsRouteModule {
  return new MarkdownContentsRouteModule(deps)
}
