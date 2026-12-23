// Command Palette Config Routes — the vault's `.obsidian/command-palette.json`. See obsidianConfigRoutes.ts.

import type { Hono } from 'hono'
import type { IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IEventBus } from '../realtime/types.js'
import { commandPaletteConfigRequestSchema, type ICommandPaletteConfigService } from '../obsidian-config/command-palette-config.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { createObsidianConfigRoutes } from './obsidianConfigRoutes.js'

export interface CommandPaletteConfigRouteDependencies {
  commandPaletteConfigService: ICommandPaletteConfigService
  accessControl: IVaultAccessControl
  vaultRegistry: IVaultRegistry
  eventBus: IEventBus
  logger: ILogger
}

/** Routes for the vault's command-palette.json, nested under /vaults/:vaultId/command-palette-config. */
export function createCommandPaletteConfigRoutes(deps: CommandPaletteConfigRouteDependencies): Hono {
  const { commandPaletteConfigService, ...rest } = deps
  return createObsidianConfigRoutes({
    ...rest,
    service: commandPaletteConfigService,
    requestSchema: commandPaletteConfigRequestSchema as never,
    filePath: '.obsidian/command-palette.json',
    invalidCode: 'COMMAND_PALETTE_CONFIG_INVALID',
    label: 'Command palette config',
  })
}
