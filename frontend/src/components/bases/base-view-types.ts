/**
 * View-type labels and the list of selectable view types (built-ins plus plugin-registered).
 */

import { useMemo, useSyncExternalStore } from 'react'
import { translateNow } from '../../i18n'
import { VIEW_TYPES } from './base-edit'
import { getBasesViewRegistration, listBasesViewRegistrations, subscribeBasesViewRegistry, getBasesViewRegistryVersion } from '../../plugins/compat/bases-view-registry'

/**
 * Display label for a view type: the built-in localised label, else the name a
 * plugin gave when it registered the type via `registerBasesView` (e.g. the
 * Maps plugin's "Map"), else the raw technical type as a last resort.
 */
export function viewTypeLabel(type: string): string {
  return ((VIEW_TYPES as readonly string[]).includes(type) ? translateNow(`basesToolbar.type_${type}` as 'basesToolbar.type_table') : undefined) ?? getBasesViewRegistration(type)?.name ?? type
}

/**
 * Every selectable view type: built-ins first, then each plugin-registered type.
 * The Bases view registry fills asynchronously as plugins (Maps, Base Graph, …)
 * load, so this subscribes to its version — otherwise a plugin-registered type
 * never appears in the "new view" / "change type" dropdowns until a `.base`
 * already holds a view of that type.
 */
export function useViewTypeIds(): string[] {
  const registryVersion = useSyncExternalStore(subscribeBasesViewRegistry, getBasesViewRegistryVersion)
  return useMemo<string[]>(() => {
    void registryVersion
    const types: string[] = [...VIEW_TYPES]
    for (const { viewId } of listBasesViewRegistrations()) {
      if (!types.includes(viewId)) types.push(viewId)
    }
    return types
  }, [registryVersion])
}
