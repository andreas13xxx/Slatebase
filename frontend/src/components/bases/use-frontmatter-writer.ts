/**
 * useFrontmatterWriter — writes one note's frontmatter for a BasesView (cell edit, Kanban move).
 */

import { useCallback, useRef } from 'react'
import type { FileContent } from '@slatebase/shared-contracts'
import type { IApiClient } from '../../api'
import { applyFrontmatterChange } from '../../utils/frontmatterWriter'
import { parseFrontmatter } from '../context-panel/utils/parseFrontmatter'
import { dispatchRealtimeVaultChange } from '../../state/realtimeVaultBridge'
import { extractErrorMessage } from '../../utils/error'

/** Applies `mutate` to the frontmatter of the note at `path` and saves it; a failure is reported as `conflictFallbackError`. */
export type FrontmatterWrite = (path: string, mutate: (fm: Record<string, unknown>) => void, conflictFallbackError: string) => Promise<void>

/** See the file comment; `onError` receives the message of a failed write. */
export function useFrontmatterWriter(apiClient: IApiClient, vaultId: string, onError: (message: string) => void): FrontmatterWrite {
  // Write one note's frontmatter back to disk with optimistic concurrency:
  // read (capturing its ETag), apply `mutate`, save with `If-Match`. If the
  // file changed between read and write the backend returns CONFLICT; we then
  // re-read the current content, re-apply the mutation on top of it and retry
  // once, so a concurrent edit elsewhere is merged rather than overwritten.
  // Backs both the cell edit and the Kanban card move — one code path so the
  // two cannot drift. The backend's vault:change excludes the writing user, so
  // we announce our own save locally; that re-runs this view's query (and every
  // embed / plugin view / open tab on the note). No optimistic row state.
  const writeFrontmatterNow = useCallback(async (
    path: string,
    mutate: (fm: Record<string, unknown>) => void,
    conflictFallbackError: string,
  ): Promise<void> => {
    const applyAndSave = async (file: FileContent): Promise<void> => {
      const { data } = parseFrontmatter(file.content)
      const fm: Record<string, unknown> = { ...(data ?? {}) }
      mutate(fm)
      const next = applyFrontmatterChange(file.content, fm, Object.keys(fm))
      await apiClient.saveFile(vaultId, path, next, file.etag)
      dispatchRealtimeVaultChange({ vaultId, action: 'saved', path, userId: '', username: '' })
    }
    try {
      try {
        await applyAndSave(await apiClient.fetchFileContent(vaultId, path))
      } catch (err) {
        if ((err as { code?: string }).code !== 'CONFLICT') throw err
        // The note changed since we read it — re-read and re-apply on top of
        // the current content, then save once more. A second failure is reported below.
        await applyAndSave(await apiClient.fetchFileContent(vaultId, path))
      }
    } catch (err) {
      // An action error, not a query error: it must not hide the truncation notice or linger
      // until the next successful query, and the user can dismiss it.
      onError(extractErrorMessage(err, conflictFallbackError))
    }
  }, [apiClient, vaultId, onError])

  // Writes to the same note run one after another: two quick edits of one note would otherwise
  // both read the same ETag, and the second would only succeed through the CONFLICT retry.
  const writeChainsRef = useRef(new Map<string, Promise<void>>())
  const writeFrontmatter = useCallback((
    path: string,
    mutate: (fm: Record<string, unknown>) => void,
    conflictFallbackError: string,
  ): Promise<void> => {
    const chains = writeChainsRef.current
    const run = (chains.get(path) ?? Promise.resolve()).then(() => writeFrontmatterNow(path, mutate, conflictFallbackError))
    chains.set(path, run)
    void run.finally(() => { if (chains.get(path) === run) chains.delete(path) })
    return run
  }, [writeFrontmatterNow])

  return writeFrontmatter
}
