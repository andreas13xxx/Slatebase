/**
 * Draws a note editor into every leaf a plugin keeps in its own split (Hover Editor's popover),
 * through a portal into the leaf's DOM. See `plugins/compat/leaf-editor-bridge.ts`.
 *
 * Each editor is Slatebase's own (`EditMode`, Live Preview): it loads the note, saves on its own
 * (debounced, flushed when it closes) and reloads when the note changes elsewhere while it has no
 * unsaved edits.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { EditorView } from '@codemirror/view'
import { EditMode } from './EditMode'
import { getLeafEditors, subscribeLeafEditors, type LeafEditorRequest } from '../plugins/compat/leaf-editor-bridge'
import { onRealtimeVaultChange } from '../state/realtimeVaultBridge'
import { removeEditorState } from '../editor/state-store'
import { resolveWikilinkTarget } from '../plugins/link-resolver'
import { warnLog } from '../plugins/compat/log'
import { extractErrorMessage } from '../utils/error'
import { useTranslation } from '../i18n'
import type { DirectoryTree, FileContent } from '../types'

/** The API calls a leaf editor needs. */
export interface ILeafEditorApiClient {
  fetchFileContent(vaultId: string, filePath: string): Promise<FileContent>
  saveFile(vaultId: string, filePath: string, content: string): Promise<unknown>
}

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
  const { t } = useTranslation()
  const { filePath, leafId } = request
  const [content, setContent] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const bufferRef = useRef<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  // The editor's per-tab state is keyed by this id; it is the leaf's own, not the note's tab.
  const tabId = `__leaf::${leafId}::${filePath}`

  /** Bumped when the note changed elsewhere and should be read again. */
  const [reloadTick, setReloadTick] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const file = await apiClient.fetchFileContent(vaultId, filePath)
        if (cancelled) return
        if (file.isBinary) {
          setLoadError(t('pluginLeafEditor.binary'))
          return
        }
        setLoadError(null)
        setContent(file.content)
      } catch (err) {
        if (!cancelled) setLoadError(extractErrorMessage(err, t('pluginLeafEditor.loadFailed')))
      }
    })()
    return () => { cancelled = true }
  }, [apiClient, vaultId, filePath, t, reloadTick])

  // A change made elsewhere (another tab, MCP, git-sync) reloads the note unless this editor
  // holds edits that are not saved yet.
  useEffect(() => onRealtimeVaultChange((change) => {
    if (change.vaultId !== vaultId || change.path !== filePath || bufferRef.current !== null) return
    setReloadTick((tick) => tick + 1)
  }), [vaultId, filePath])

  // Hand the CodeMirror view to the leaf (`MarkdownView.editor`) once it is mounted.
  useEffect(() => {
    if (content === null) return
    const cm = hostRef.current?.querySelector<HTMLElement>('.cm-editor')
    const view = cm ? EditorView.findFromDOM(cm) : null
    request.onViewChange(view)
    return () => request.onViewChange(null)
  }, [content, request])

  useEffect(() => () => removeEditorState(tabId), [tabId])

  const handleChange = useCallback((next: string) => {
    bufferRef.current = next
  }, [])

  const handleSave = useCallback(() => {
    const next = bufferRef.current
    if (next === null) return
    setSaving(true)
    apiClient.saveFile(vaultId, filePath, next).then(
      () => {
        if (bufferRef.current === next) bufferRef.current = null
        setSaveError(null)
      },
      (err: unknown) => { setSaveError(extractErrorMessage(err, t('pluginLeafEditor.saveFailed'))) },
    ).finally(() => setSaving(false))
  }, [apiClient, vaultId, filePath, t])

  if (loadError) return <div className="plugin-leaf-editor plugin-leaf-editor--error" role="alert">{loadError}</div>
  if (content === null) return <div className="plugin-leaf-editor" role="status" aria-live="polite">{t('pluginLeafEditor.loading')}</div>

  return (
    <div className="plugin-leaf-editor" ref={hostRef}>
      <EditMode
        content={content}
        onChange={handleChange}
        onSave={handleSave}
        onCancel={() => {}}
        saving={saving}
        error={saveError}
        filePath={filePath}
        tabId={tabId}
        livePreviewMode={true}
        livePreviewOptions={{
          vaultId,
          directoryTree,
          onInternalLinkClick: (target) => {
            // The editor reports the link text; the leaf needs the note's path.
            const resolved = resolveWikilinkTarget(target, directoryTree, filePath)
            if (resolved) request.onOpenLink(resolved)
            else warnLog(`[PluginLeafEditors] The link "${target}" matches no note in the vault; nothing opened.`)
          },
        }}
      />
    </div>
  )
}
