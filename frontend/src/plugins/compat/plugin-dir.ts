/**
 * Plugin directory helpers.
 *
 * Obsidian gives every entry of `app.plugins.manifests` a `dir`: the plugin's
 * folder inside the vault (`<configDir>/plugins/<id>`). Plugins build file paths
 * from it (Hot Reload stats `${dir}/main.js` and splits it to get the folder
 * name), so a manifest without it breaks them on first access.
 */

import type { PluginManifestData } from './types';

/** Default Obsidian config folder; Slatebase vaults always use this one. */
export const DEFAULT_CONFIG_DIR = '.obsidian';

/** Folder that holds all plugins of a vault (`app.plugins.getPluginFolder()`). */
export function getPluginFolder(configDir: string = DEFAULT_CONFIG_DIR): string {
  return `${configDir}/plugins`;
}

/** Vault-relative directory of one plugin, e.g. `.obsidian/plugins/hot-reload`. */
export function getPluginDir(pluginId: string, configDir: string = DEFAULT_CONFIG_DIR): string {
  return `${getPluginFolder(configDir)}/${pluginId}`;
}

/** Copy of the manifest with Obsidian's `dir` field set (an existing `dir` is kept). */
export function withPluginDir<T extends PluginManifestData>(manifest: T): T & { dir: string } {
  const dir = typeof manifest.dir === 'string' && manifest.dir !== '' ? manifest.dir : getPluginDir(manifest.id);
  return { ...manifest, dir };
}
