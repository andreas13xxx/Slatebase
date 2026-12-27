/**
 * Where an import from the toolbar or user menu puts its files: the folder last clicked in the
 * explorer, else the folder of the note open in the active tab, else the vault root ('').
 */

import type { ExplorerFocus } from '../state/explorerFocusStore'

/** The part of a tab this needs. */
interface ImportTargetTab {
  vaultId: string
  filePath: string
}

/** Everything the choice depends on. */
export interface ImportTargetInput {
  vaultId: string
  /** Last folder clicked in the explorer. */
  focus: ExplorerFocus | null
  /** True when `folder` still exists in the vault (a clicked folder may have been deleted since). */
  folderExists: (folder: string) => boolean
  activeTab: ImportTargetTab | undefined
}

/**
 * Vault-relative folder to import into. The clicked explorer folder wins while it belongs to this
 * vault and still exists. Otherwise it is the folder of the active tab's note; a tab of another
 * vault, a view tab (`__…`) and a note in the vault root all give '' (the vault root).
 */
export function importTargetFolder({ vaultId, focus, folderExists, activeTab }: ImportTargetInput): string {
  if (focus && focus.vaultId === vaultId && folderExists(focus.folder)) return focus.folder
  if (!activeTab || activeTab.vaultId !== vaultId || activeTab.filePath.startsWith('__')) return ''
  const slash = activeTab.filePath.lastIndexOf('/')
  return slash === -1 ? '' : activeTab.filePath.slice(0, slash)
}
