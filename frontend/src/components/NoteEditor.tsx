/**
 * A note's own Live Preview editor outside a tab: it loads the note, saves on its own (debounced,
 * flushed when it closes) and reloads when the note changes elsewhere while it has no unsaved edits.
 *
 * Used for the leaves a plugin keeps in its own split (`PluginLeafEditors`) and for the note cards
 * of a canvas, which Obsidian edits in place too.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { EditMode } from './EditMode'
import { onRealtimeVaultChange } from '../state/realtimeVaultBridge'
import { removeEditorState } from '../editor/state-store'
import { resolveWikilinkTarget } from '../plugins/link-resolver'
import { warnLog } from '../plugins/compat/log'
import { extractErrorMessage } from '../utils/error'
import { useTranslation } from '../i18n'
import type { DirectoryTree, FileContent } from '../types'

/** The API calls a note editor needs. */
export interface INoteEditorApiClient {
  fetchFileContent(vaultId: string, filePath: string): Promise<FileContent>
  saveFile(vaultId: string, filePath: string, content: string): Promise<unknown>
}

export interface NoteEditorProps {
  vaultId: string
  filePath: string
  apiClient: INoteEditorApiClient
  directoryTree: DirectoryTree | null
  /** Key of the editor's per-tab state; unique per place the note is shown. */
  editorId: string
  /** An internal link was clicked; receives the note path it resolves to. */
  onOpenLink(path: string): void
  /** Gets the CodeMirror view once mounted, `null` when it goes away. */
  onViewChange?: (view: EditorView | null) => void
  /** Extra class on the editor's host element. */
  className?: string
  /** Embedded in another view (canvas card): plugin UI for the note's own view does not attach. */
  embedded?: boolean
}

/** Live Preview editor for one note, loading and saving it by itself. */
export function NoteEditor({ vaultId, filePath, apiClient, directoryTree, editorId, onOpenLink, onViewChange, className, embedded }: NoteEditorProps) {
  const { t } = useTranslation()
  const [content, setContent] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const bufferRef = useRef<string | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const hostClass = className ? `plugin-leaf-editor ${className}` : 'plugin-leaf-editor'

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

  useEffect(() => {
    if (content === null || !onViewChange) return
    const cm = hostRef.current?.querySelector<HTMLElement>('.cm-editor')
    const view = cm ? EditorView.findFromDOM(cm) : null
    onViewChange(view)
    return () => onViewChange(null)
  }, [content, onViewChange])

  useEffect(() => () => removeEditorState(editorId), [editorId])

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

  if (loadError) return <div className={`${hostClass} plugin-leaf-editor--error`} role="alert">{loadError}</div>
  if (content === null) return <div className={hostClass} role="status" aria-live="polite">{t('pluginLeafEditor.loading')}</div>

  return (
    <div className={hostClass} ref={hostRef}>
      <EditMode
        content={content}
        onChange={handleChange}
        onSave={handleSave}
        onCancel={() => {}}
        saving={saving}
        error={saveError}
        filePath={filePath}
        tabId={editorId}
        {...(embedded ? { embedded } : {})}
        livePreviewMode={true}
        livePreviewOptions={{
          vaultId,
          directoryTree,
          onInternalLinkClick: (target) => {
            // The editor reports the link text; the caller needs the note's path.
            const resolved = resolveWikilinkTarget(target, directoryTree, filePath)
            if (resolved) onOpenLink(resolved)
            else warnLog(`[NoteEditor] The link "${target}" matches no note in the vault; nothing opened.`)
          },
        }}
      />
    </div>
  )
}
