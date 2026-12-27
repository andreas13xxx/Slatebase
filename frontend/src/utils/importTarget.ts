/**
 * Where an import from the toolbar or user menu puts its files: the folder of the note that is
 * open in the active tab ('' = vault root when there is none).
 */

/** The part of a tab this needs. */
interface ImportTargetTab {
  vaultId: string
  filePath: string
}

/**
 * Vault-relative folder of the active tab's file, for imports into `vaultId`.
 * A tab of another vault, a view tab (`__…`) and a file in the vault root all give '' (the vault root).
 */
export function importTargetFolder(vaultId: string, activeTab: ImportTargetTab | undefined): string {
  if (!activeTab || activeTab.vaultId !== vaultId || activeTab.filePath.startsWith('__')) return ''
  const slash = activeTab.filePath.lastIndexOf('/')
  return slash === -1 ? '' : activeTab.filePath.slice(0, slash)
}
