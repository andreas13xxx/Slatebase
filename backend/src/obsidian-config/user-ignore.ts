// "Excluded files" of a vault (`userIgnoreFilters` in `.obsidian/app.json`) as a per-request matcher.
// The matching rules live in @slatebase/shared-contracts (also used by the frontend); this reads the
// vault's app.json and applies them. Used to keep excluded files out of search and the graph, as Obsidian does.

import { createUserIgnoreMatcher } from '@slatebase/shared-contracts'
import { re2RegexFactory } from '../mcp/regex-engine.js'
import type { ILogger } from '../logger/index.js'
import type { IAppConfigService } from './app-config.js'

/** Answers "is this vault path excluded?" for one vault, as read from its app.json just now. */
export type UserIgnoreMatcher = (path: string) => boolean

/** Resolves the matcher for a vault. Never rejects: a vault that cannot be read excludes nothing. */
export type UserIgnoreResolver = (vaultId: string) => Promise<UserIgnoreMatcher>

const NOTHING_IGNORED: UserIgnoreMatcher = () => false

/**
 * Creates the resolver. The file is read on every call (it is small, and a change in Obsidian or in the
 * settings must apply to the next search without a restart).
 *
 * @param findStoragePath - Storage path of a vault, or `undefined` for an unknown vault
 * @param appConfig - Reads `.obsidian/app.json`
 * @param logger - Reports an unreadable file and invalid regular expressions (a failed read excludes nothing)
 */
export function createUserIgnoreResolver(
  findStoragePath: (vaultId: string) => string | undefined,
  appConfig: IAppConfigService,
  logger: ILogger,
): UserIgnoreResolver {
  return async (vaultId) => {
    const storagePath = findStoragePath(vaultId)
    if (storagePath === undefined) return NOTHING_IGNORED
    try {
      const raw = (await appConfig.get(storagePath, vaultId))['userIgnoreFilters']
      const filters = Array.isArray(raw) ? raw.filter((f): f is string => typeof f === 'string') : []
      return createUserIgnoreMatcher(filters, (filter, error) => {
        logger.warn('Invalid regular expression in "Excluded files"; it excludes nothing', {
          vaultId, filter, error: error instanceof Error ? error.message : String(error),
        })
      }, (source) => re2RegexFactory(source, ''))
    } catch (error) {
      logger.warn('Could not read userIgnoreFilters from app.json; nothing is excluded', {
        vaultId, error: error instanceof Error ? error.message : String(error),
      })
      return NOTHING_IGNORED
    }
  }
}
