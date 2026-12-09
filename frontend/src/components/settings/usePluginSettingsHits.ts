/**
 * Search hits inside the settings of installed plugins, for the settings search. While a query is active, the
 * settings tabs of the active plugins are indexed (one at a time, cached) and matched against the query.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { PluginContext } from '../../plugins/compat/plugin-context'
import { indexPluginSettings, type ProbeableSettingTab } from '../../plugins/compat/plugin-settings-search'

/** Hits of one plugin: its name when that matched, and the matching setting texts. */
export interface PluginSettingsHit {
  pluginId: string
  pluginName: string
  nameMatches: boolean
  texts: string[]
}

/** Matching texts shown per plugin; more would drown the navigation. */
const MAX_TEXTS_PER_PLUGIN = 6

/**
 * @param query - The lower-cased, trimmed search query; empty = no search, nothing is indexed.
 * @returns Plugins whose name or settings contain the query.
 */
export function usePluginSettingsHits(query: string): PluginSettingsHit[] {
  const pluginContext = useContext(PluginContext)
  const [indexed, setIndexed] = useState<Record<string, string[]>>({})

  const active = useMemo(
    () => (pluginContext?.plugins ?? []).filter((p) => p.status === 'active' && pluginContext?.settingTabRegistry.has(p.pluginId) === true),
    [pluginContext],
  )

  useEffect(() => {
    if (query === '' || pluginContext === null) return undefined
    let cancelled = false
    void (async () => {
      for (const plugin of active) {
        const tab = pluginContext.settingTabRegistry.get(plugin.pluginId) as unknown as ProbeableSettingTab | undefined
        if (tab === undefined) continue
        const texts = await indexPluginSettings(plugin.pluginId, plugin.manifest.version, tab)
        if (cancelled) return
        setIndexed((prev) => (prev[plugin.pluginId] === texts ? prev : { ...prev, [plugin.pluginId]: texts }))
      }
    })()
    return () => { cancelled = true }
  }, [query, active, pluginContext])

  return useMemo(() => {
    if (query === '') return []
    const hits: PluginSettingsHit[] = []
    for (const plugin of active) {
      const pluginName = plugin.manifest.name
      const nameMatches = pluginName.toLowerCase().includes(query)
      const texts = (indexed[plugin.pluginId] ?? []).filter((text) => text.toLowerCase().includes(query)).slice(0, MAX_TEXTS_PER_PLUGIN)
      if (nameMatches || texts.length > 0) hits.push({ pluginId: plugin.pluginId, pluginName, nameMatches, texts })
    }
    return hits
  }, [query, active, indexed])
}
