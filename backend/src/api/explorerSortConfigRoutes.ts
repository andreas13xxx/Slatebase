// Explorer Sort Config Routes — the file explorer's sort order in the vault's `.obsidian/workspace.json`.
// See obsidianConfigRoutes.ts and obsidian-config/explorer-sort-config.ts.

import type { Hono } from 'hono'
import type { IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IEventBus } from '../realtime/types.js'
import { explorerSortConfigRequestSchema, type IExplorerSortConfigService } from '../obsidian-config/explorer-sort-config.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { createObsidianConfigRoutes } from './obsidianConfigRoutes.js'

export interface ExplorerSortConfigRouteDependencies {
  explorerSortConfigService: IExplorerSortConfigService
  accessControl: IVaultAccessControl
  vaultRegistry: IVaultRegistry
  eventBus: IEventBus
  logger: ILogger
}

/** Routes for the explorer sort order, nested under /vaults/:vaultId/explorer-sort-config. */
export function createExplorerSortConfigRoutes(deps: ExplorerSortConfigRouteDependencies): Hono {
  const { explorerSortConfigService, ...rest } = deps
  return createObsidianConfigRoutes({
    ...rest,
    service: explorerSortConfigService,
    requestSchema: explorerSortConfigRequestSchema as never,
    filePath: '.obsidian/workspace.json',
    invalidCode: 'WORKSPACE_LAYOUT_INVALID',
    label: 'Explorer sort config',
  })
}
