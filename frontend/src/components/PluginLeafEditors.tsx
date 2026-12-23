/**
 * Draws a note editor into every leaf a plugin keeps in its own split (Hover Editor's popover),
 * through a portal into the leaf's DOM. See `plugins/compat/leaf-editor-bridge.ts`.
 *
 * Each editor is Slatebase's own (`EditMode`, Live Preview): it loads the note, saves on its own
 * (debounced, flushed when it closes) and reloads when the note changes elsewhere while it has no
 * unsaved edits.
 */
import { useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { getLeafEditors, subscribeLeafEditors, type LeafEditorRequest } from '../plugins/compat/leaf-editor-bridge'
import { NoteEditor, type INoteEditorApiClient } from './NoteEditor'
import type { DirectoryTree } from '../types'

/** The API calls a leaf editor needs. */
export type ILeafEditorApiClient = INoteEditorApiClient

export interface PluginLeafEditorsProps {
  vaultId: string | null
  apiClient: ILeafEditorApiClient | null
  directoryTree: DirectoryTree | null
}

/** Renders one editor per registered plugin leaf. */
export function PluginLeafEditors({ vaultId, apiClient, directoryTree }: PluginLeafEditorsProps) {
  const requests = useSyncExternalStore(subscribeLeafEditors, getLeafEditors)
  if (!vaultId || !apiClient) return null
  return (
    <>
      {requests.map((request) => createPortal(
        <LeafEditor
          key={`${request.leafId}::${request.filePath}`}
          request={request}
          vaultId={vaultId}
          apiClient={apiClient}
          directoryTree={directoryTree}
        />,
        request.el,
        request.leafId,
      ))}
    </>
  )
}

interface LeafEditorProps {
  request: LeafEditorRequest
  vaultId: string
  apiClient: ILeafEditorApiClient
  directoryTree: DirectoryTree | null
}

function LeafEditor({ request, vaultId, apiClient, directoryTree }: LeafEditorProps) {
  const { filePath, leafId } = request
  return (
    <NoteEditor
      vaultId={vaultId}
      filePath={filePath}
      apiClient={apiClient}
      directoryTree={directoryTree}
      // The editor's per-tab state is keyed by this id; it is the leaf's own, not the note's tab.
      editorId={`__leaf::${leafId}::${filePath}`}
      onOpenLink={(path) => request.onOpenLink(path)}
      onViewChange={request.onViewChange}
    />
  )
}
