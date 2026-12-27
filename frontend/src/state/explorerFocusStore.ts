/**
 * The folder the user last clicked in the file explorer: a folder itself, the folder of a clicked
 * file, or the vault root for a click on the vault header. Imports from the toolbar and user menu
 * go there. Plain module state: nothing renders from it, it is only read when an import starts.
 */

export interface ExplorerFocus {
  vaultId: string
  /** Vault-relative folder path; '' is the vault root. */
  folder: string
}

let focus: ExplorerFocus | null = null

/** Remember the folder the user just clicked. */
export function setExplorerFocus(next: ExplorerFocus): void {
  focus = next
}

/** The last clicked folder, or null when nothing was clicked yet. */
export function getExplorerFocus(): ExplorerFocus | null {
  return focus
}

/** Forget the clicked folder (tests, logout). */
export function clearExplorerFocus(): void {
  focus = null
}

/** Folder part of a vault-relative file path ('' for a file in the root). */
export function parentFolderOf(filePath: string): string {
  const slash = filePath.lastIndexOf('/')
  return slash === -1 ? '' : filePath.slice(0, slash)
}
