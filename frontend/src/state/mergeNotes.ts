import type { Dispatch } from 'react'
import type { IApiClient } from '../api'
import { translateNow } from '../i18n'
import type { TabAction, TabEntry } from './tabState'

/** Inputs for {@link mergeNotes}. */
export interface MergeNotesParams {
  apiClient: IApiClient
  vaultId: string
  /** The note that is appended and then deleted. */
  sourcePath: string
  /** The note that receives the text. */
  targetPath: string
  /** Open tabs, so unsaved editor text is not lost. */
  tabs: readonly TabEntry[]
  tabDispatch: Dispatch<TabAction>
}

/** Error whose message already names the reason; shown to the user as is. */
export class MergeNotesError extends Error {}

/**
 * Appends one note to another and deletes the source — the single
 * implementation behind the `note-composer:merge-file` command and the file
 * explorer's "Merge with…" entry.
 *
 * The source text comes from its open tab (including unsaved editor text),
 * else from the server. A target with unsaved edits is refused: writing the
 * server copy over it would lose those edits. An open, clean target tab is
 * refreshed with the merged text.
 *
 * @throws MergeNotesError when the merge is refused for a known reason.
 */
export async function mergeNotes({ apiClient, vaultId, sourcePath, targetPath, tabs, tabDispatch }: MergeNotesParams): Promise<void> {
  if (targetPath === sourcePath) throw new MergeNotesError(translateNow('fileOps.mergeSelfError'))

  const find = (path: string) => tabs.find((tab) => tab.vaultId === vaultId && tab.filePath === path)
  const sourceTab = find(sourcePath)
  const targetTab = find(targetPath)
  if (targetTab?.editBuffer != null) throw new MergeNotesError(translateNow('fileOps.mergeTargetDirty', { name: targetTab.fileName }))

  const source = sourceTab && !sourceTab.loading && !sourceTab.isBinary
    ? (sourceTab.editBuffer ?? sourceTab.content)
    : (await apiClient.fetchFileContent(vaultId, sourcePath)).content
  const target = await apiClient.fetchFileContent(vaultId, targetPath)
  const merged = `${target.content}\n\n${source}`

  await apiClient.saveFile(vaultId, targetPath, merged)
  await apiClient.deleteContent(vaultId, sourcePath)
  tabDispatch({ type: 'CLOSE_TABS_BY_PATH', payload: { pathPrefix: sourcePath } })
  if (targetTab) tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId: targetTab.id, content: merged, isBinary: false } })
}
