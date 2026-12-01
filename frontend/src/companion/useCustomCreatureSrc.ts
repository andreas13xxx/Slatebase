/**
 * The data URL of a vault creature's drawing, or null for built-in creatures
 * and while the drawing is loading or was rejected.
 *
 * @module companion/useCustomCreatureSrc
 */

import { useEffect, useState } from 'react'
import type { IApiClient } from '../api'
import { loadCustomCreature, parseCustomCreature } from './customCreature'

/** Resolves `creature` (`custom-<id>`) to a drawing; built-in creatures give null. */
export function useCustomCreatureSrc(creature: string, apiClient: IApiClient, vaultId: string): string | null {
  const [loaded, setLoaded] = useState<{ creature: string; src: string | null } | null>(null)

  useEffect(() => {
    const id = parseCustomCreature(creature)
    if (id === null) return
    let cancelled = false
    void loadCustomCreature(apiClient, vaultId, id).then((src) => {
      if (!cancelled) setLoaded({ creature, src })
    })
    return () => { cancelled = true }
  }, [creature, apiClient, vaultId])

  return loaded !== null && loaded.creature === creature ? loaded.src : null
}
