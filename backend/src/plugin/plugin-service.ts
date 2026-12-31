// PluginService — Business-logic layer between plugin routes and the
// InstalledPluginStore/PluginInstaller, matching the routes → service → store
// layering used by vault/chat/user. Routes stay responsible for auth checks
// and HTTP status mapping; this service owns everything else.

import type { IInstalledPluginStore, PluginManifest, PluginRegistryData } from './types.js'
import type { IPluginInstaller, PluginInstallResult } from './plugin-installer.js'
import type { IEventBus } from '../realtime/types.js'

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * Business logic for managing the plugins of a vault: listing them (they live in the
 * vault's `.obsidian/plugins/` folder), installing from a ZIP, and reading/writing per-plugin data.
 */
export interface IPluginService {
  /** Installs a plugin from an uploaded ZIP buffer. */
  installFromZip(vaultId: string, zipBuffer: Buffer): Promise<PluginInstallResult>
  /** Saves the plugin registry (activation status, permissions). */
  saveRegistry(vaultId: string, registry: PluginRegistryData): Promise<void>
  /** Loads the plugin registry. */
  loadRegistry(vaultId: string): Promise<PluginRegistryData | null>
  /** Atomically read-modify-write the registry. See `IInstalledPluginStore.mutateRegistry`. */
  mutateRegistry(vaultId: string, fn: (current: PluginRegistryData | null) => PluginRegistryData): Promise<PluginRegistryData>
  /** Lists all plugins installed for a vault. */
  listPlugins(vaultId: string): Promise<PluginManifest[]>
  /** Loads a single plugin's manifest. */
  getManifest(vaultId: string, pluginId: string): Promise<PluginManifest | null>
  /** Deletes a plugin and all its data. */
  deletePlugin(vaultId: string, pluginId: string): Promise<void>
  /** Loads a plugin's bundle (main.js). */
  loadBundle(vaultId: string, pluginId: string): Promise<string | null>
  /** Loads a plugin's styles (styles.css). */
  loadStyles(vaultId: string, pluginId: string): Promise<string | null>
  /** Loads a plugin's settings (data.json). */
  loadSettings(vaultId: string, pluginId: string): Promise<string | null>
  /** Saves a plugin's settings (data.json). */
  saveSettings(vaultId: string, pluginId: string, data: string): Promise<void>
}

// ─── Implementation ──────────────────────────────────────────────────────────

export class PluginService implements IPluginService {
  constructor(
    private readonly pluginStore: IInstalledPluginStore,
    private readonly pluginInstaller: IPluginInstaller,
    private readonly eventBus?: IEventBus,
    /** Users who may see the vault; without it the change event is not sent (it used to go to everyone). */
    private readonly getUsersWithAccess?: (vaultId: string) => Promise<string[]>,
  ) {}

  async installFromZip(vaultId: string, zipBuffer: Buffer): Promise<PluginInstallResult> {
    return this.pluginInstaller.installFromZip(vaultId, zipBuffer)
  }

  /**
   * Saves the registry and mirrors *changes* of the activation into the vault's
   * `community-plugins.json` (the list Obsidian uses). The client sends a snapshot of every
   * plugin it knows, most of them unchanged — so only a plugin whose state differs from what
   * is in effect now is touched: switched on → added, switched off → removed. A plugin that is
   * `inactive` in the snapshot but enabled in the list stays enabled; it may have been enabled
   * in Obsidian since the client last looked, and removing it would switch it off there.
   * A plugin in `error` state keeps its place in the list — a failure to load it here says
   * nothing about Obsidian — and plugins the registry does not mention are left alone.
   * The list is updated first, so an invalid `community-plugins.json` rejects the save
   * (CommunityPluginsFileInvalidError) before anything is written.
   */
  async saveRegistry(vaultId: string, registry: PluginRegistryData): Promise<void> {
    // Only plugins that are really in the vault may be listed: the keys come from the request body.
    const installed = new Set((await this.pluginStore.listPlugins(vaultId)).map((manifest) => manifest.id))
    const stored = await this.pluginStore.loadRegistry(vaultId)
    const isOn = (status: string | undefined): boolean => status === 'active' || status === 'loading'

    await this.pluginStore.updateEnabledIds(vaultId, (current) => {
      const next = new Set(current)
      for (const [pluginId, entry] of Object.entries(registry.plugins)) {
        // In effect now = approved here AND listed (see loadRegistry).
        const wasOn = isOn(stored?.plugins[pluginId]?.status) && current.includes(pluginId)
        if (isOn(entry.status)) {
          if (!wasOn && installed.has(pluginId)) next.add(pluginId)
        } else if (entry.status === 'inactive' && wasOn) {
          next.delete(pluginId)
        }
      }
      return [...next]
    })
    await this.pluginStore.saveRegistry(vaultId, registry)
  }

  /**
   * Loads the registry. The server's approval (`status: active`) only counts while the plugin is
   * also listed in the vault's `community-plugins.json`: disabling a plugin in Obsidian switches
   * it off here, and a plugin that merely arrives in the vault (sync, file API) or is enabled
   * only in Obsidian never starts here on its own — activating it in Slatebase is a separate,
   * explicit step.
   *
   * A plugin saved as `error` that is still listed is handed out as `active` (without the old
   * message): like Obsidian, which starts every enabled plugin on every launch, the client tries
   * it again, and the status is rewritten by the outcome. A stale failure never sticks, and a
   * failure that happens again is reported afresh. An `error` plugin that is not listed stays as it is.
   */
  async loadRegistry(vaultId: string): Promise<PluginRegistryData | null> {
    const registry = await this.pluginStore.loadRegistry(vaultId)
    if (registry === null) return null

    const enabled = new Set(await this.pluginStore.loadEnabledIds(vaultId))
    const plugins: PluginRegistryData['plugins'] = {}
    for (const [pluginId, entry] of Object.entries(registry.plugins)) {
      const switchedOff = (entry.status === 'active' || entry.status === 'loading') && !enabled.has(pluginId)
      if (switchedOff) {
        plugins[pluginId] = { ...entry, status: 'inactive' }
      } else if (entry.status === 'error' && enabled.has(pluginId)) {
        const { error: _staleError, ...retry } = entry
        plugins[pluginId] = { ...retry, status: 'active' }
      } else {
        plugins[pluginId] = entry
      }
    }
    return { ...registry, plugins }
  }

  async mutateRegistry(
    vaultId: string,
    fn: (current: PluginRegistryData | null) => PluginRegistryData,
  ): Promise<PluginRegistryData> {
    return this.pluginStore.mutateRegistry(vaultId, fn)
  }

  async listPlugins(vaultId: string): Promise<PluginManifest[]> {
    return this.pluginStore.listPlugins(vaultId)
  }

  async getManifest(vaultId: string, pluginId: string): Promise<PluginManifest | null> {
    return this.pluginStore.loadManifest(vaultId, pluginId)
  }

  async deletePlugin(vaultId: string, pluginId: string): Promise<void> {
    await this.pluginStore.deletePlugin(vaultId, pluginId)
  }

  async loadBundle(vaultId: string, pluginId: string): Promise<string | null> {
    return this.pluginStore.loadBundle(vaultId, pluginId)
  }

  async loadStyles(vaultId: string, pluginId: string): Promise<string | null> {
    return this.pluginStore.loadStyles(vaultId, pluginId)
  }

  async loadSettings(vaultId: string, pluginId: string): Promise<string | null> {
    return this.pluginStore.loadSettings(vaultId, pluginId)
  }

  async saveSettings(vaultId: string, pluginId: string, data: string): Promise<void> {
    await this.pluginStore.saveSettings(vaultId, pluginId, data)
    // Lets any other open tab/device with this plugin loaded for this vault
    // reload its settings instead of silently drifting from what was just
    // saved — the frontend's own recent-write tracker (settings-manager.ts)
    // suppresses this for the tab that made the write itself.
    if (this.eventBus === undefined || this.getUsersWithAccess === undefined) return
    try {
      const userIds = await this.getUsersWithAccess(vaultId)
      this.eventBus.publish({
        type: 'plugin-settings:change',
        payload: { vaultId, pluginId },
        target: { kind: 'users', userIds },
      })
    } catch {
      // The settings are saved; only the live hint to other tabs is lost.
    }
  }
}
