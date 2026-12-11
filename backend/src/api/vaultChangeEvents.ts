// Publishes `vault:change` for changes that routes make to vault files outside the file API
// (plugins, themes, snippets), so other clients of the vault can refresh.

import type { Context } from 'hono'
import type { SessionContext } from '../auth/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IEventBus } from '../realtime/types.js'

export interface VaultChangePublisherDeps {
  eventBus: IEventBus
  accessControl: IVaultAccessControl
  logger: ILogger
}

/**
 * The browser window that made the write, from its `X-Client-Id` header. Carried in the
 * `vault:change` payload as `originId` so that window can skip its own echo while every
 * other window (including a second one of the same user) still hears about the change.
 */
export function clientOriginOf(c: Context): string | null {
  const header = c.req.header('X-Client-Id')
  return header !== undefined && header.length > 0 && header.length <= 128 ? header : null
}

/**
 * Tells the other clients of the vault that `path` (relative to the vault root) changed.
 * The writing window is named in `originId` and skips its own echo: the response already
 * told it. Best-effort — the write itself has succeeded, so a failure to notify is logged
 * and swallowed.
 */
export async function publishVaultChange(
  deps: VaultChangePublisherDeps,
  c: Context,
  vaultId: string,
  path: string,
  action: 'saved' | 'deleted',
): Promise<void> {
  const session = c.get('session') as SessionContext | undefined
  if (session === undefined) return
  try {
    deps.eventBus.publish({
      type: 'vault:change',
      payload: { vaultId, action, path, userId: session.userId, username: session.username, originId: clientOriginOf(c) },
      target: { kind: 'users', userIds: await deps.accessControl.getUsersWithAccess(vaultId) },
    })
  } catch (error) {
    deps.logger.warn('Failed to publish vault change event', {
      path,
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

/** Path of a plugin's manifest — the file whose appearance or removal marks a plugin as (un)installed. */
export function pluginManifestPath(pluginId: string): string {
  return `.obsidian/plugins/${pluginId}/manifest.json`
}

/**
 * The plugins folder as a whole, for changes to several plugins at once (bulk update): one event
 * instead of one per plugin, since every client reloads its file tree for each event it gets.
 */
export const PLUGINS_FOLDER_PATH = '.obsidian/plugins/'

/** The list of enabled plugins, which the registry mirrors. */
export const COMMUNITY_PLUGINS_PATH = '.obsidian/community-plugins.json'
