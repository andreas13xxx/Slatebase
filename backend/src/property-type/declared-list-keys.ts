/**
 * The property keys the vault's property-type registry declares as lists (`list`, `tags`,
 * `aliases`). A Bases query adds them to the index-observed `listKeys`, so a list-typed property
 * with a single current value is still read as a list. Shared by the REST query route and the
 * MCP `query_base` tool, so both read the same base the same way.
 */

import type { IPropertyTypeService } from './types.js'
import type { ILogger } from '../logger/index.js'

/** Property types whose values are lists. */
const LIST_PROPERTY_TYPES: ReadonlySet<string> = new Set(['list', 'tags', 'aliases'])

/**
 * The declared list keys of the vault, or `[]` when the registry cannot be read (logged): the
 * index-observed list keys and the engine's static fallback still apply then.
 */
export async function declaredListKeys(service: IPropertyTypeService, vaultId: string, logger: ILogger): Promise<string[]> {
  try {
    const registry = await service.getRegistry(vaultId)
    return registry.entries.filter((e) => LIST_PROPERTY_TYPES.has(e.type)).map((e) => e.key)
  } catch (error) {
    logger.warn('Failed to read property-type registry for base query', { vaultId, error: String(error) })
    return []
  }
}

/** `observed` plus `declared`, without duplicates. */
export function mergeListKeys(observed: readonly string[] | undefined, declared: readonly string[]): string[] | undefined {
  if (declared.length === 0) return observed ? [...observed] : undefined
  return [...new Set([...(observed ?? []), ...declared])]
}
