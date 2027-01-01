/**
 * Members a real Obsidian `MarkdownView` always carries and plugins read without a guard:
 * `inlineTitleEl`, `editMode.clipboardManager`.
 *
 * Why they must exist even where Slatebase has no equivalent: Obsidian builds them with the view, so plugins touch
 * them in `onLayoutReady`, on `css-change` and in `layout-change` handlers (Iconize: `inlineTitleEl.parentElement`,
 * PDF++: `editMode.clipboardManager.constructor.prototype`). An `undefined` there is a TypeError in the plugin that
 * Obsidian never produces.
 */
import { getActiveEditorView } from '../../editor/plugin-extensions'
import { editorInfoField } from '../../editor/editor-state-fields'
import { markFileEventHandled } from '../../editor/handled-file-events'
import { externalContentSync } from '../../editor/doc-sync-registry'
import { showToast } from '../../components/ToastNotification'
import { isEmbeddableFile } from '../../utils/pathUtils'
import { debugOnce } from './log'

/** The part of a MarkdownView these members need. */
export interface MarkdownViewMemberHost {
  file?: { path: string } | null
  app?: unknown
}

/** The CodeMirror editor showing `path`, when it is the active one. */
export function editorDomFor(path: string): HTMLElement | null {
  const view = getActiveEditorView()
  if (!view) return null
  return view.state.field(editorInfoField, false)?.file?.path === path ? view.dom : null
}

/**
 * `MarkdownView.clear()`: empties the note's editor without touching the file. The change counts as external, so
 * it neither marks the tab dirty nor arms the auto-save; the file on disk stays as it was until the user types.
 * Returns whether an editor showed the note.
 */
export function clearEditorFor(path: string): boolean {
  const view = getActiveEditorView()
  if (!view || view.state.field(editorInfoField, false)?.file?.path !== path) return false
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: '' },
    annotations: externalContentSync.of(true),
  })
  return true
}

const detachedTitles = new WeakMap<object, HTMLElement>()

/**
 * `MarkdownView.inlineTitleEl`: the note's inline title element.
 *
 * The live `.inline-title` of the editor when this note is the one being edited. Otherwise (note not shown, or the
 * inline title switched off in app.json, where Obsidian keeps the element but hides it) a detached `div.inline-title`
 * kept per view, so plugins that check `parentElement` or `instanceof HTMLElement` take their "nothing to decorate"
 * path instead of throwing.
 */
export function inlineTitleElFor(host: MarkdownViewMemberHost): HTMLElement {
  const live = host.file ? editorDomFor(host.file.path)?.querySelector<HTMLElement>('.inline-title') : null
  if (live) return live
  let detached = detachedTitles.get(host)
  if (!detached) {
    detached = document.createElement('div')
    detached.className = 'inline-title'
    detachedTitles.set(host, detached)
    debugOnce(
      'markdown-view-inline-title-detached',
      '[PluginCompat] MarkdownView.inlineTitleEl is not part of the page while the note has no inline title on screen; plugins decorating it have nothing to attach to.',
    )
  }
  return detached
}

/**
 * Obsidian's `ClipboardManager`: the object behind a markdown editor's paste and drop handling. Plugins patch its
 * prototype (PDF++ `handleDragOver`/`handleDrop`, Custom Attachment Location `insertFiles`) and read `info`.
 *
 * Slatebase's editor handles paste, drop and image insertion in its own CodeMirror handlers and does not route them
 * through this object, so the methods are present for patching and `info`/`app` for reading, and warn when called.
 */
export class ClipboardManager {
  readonly app: unknown
  readonly info: unknown

  constructor(info: unknown) {
    this.info = info
    this.app = (info as { app?: unknown } | null)?.app ?? null
  }

  /** Shows that dropping files here is allowed. */
  handleDragOver(evt: unknown): void {
    const e = evt as DragEvent
    if (!e.dataTransfer?.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  /**
   * Stores dropped files as attachments and links them at the drop point. Returns whether files were
   * handled; the event is then cancelled so the editor's own drop handling does not insert them twice.
   */
  handleDrop(evt: unknown): boolean {
    const e = evt as DragEvent
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (files.length === 0) return false
    e.preventDefault()
    markFileEventHandled(e)
    const view = getActiveEditorView()
    const at = view?.posAtCoords({ x: e.clientX, y: e.clientY }) ?? undefined
    this.insertInBackground(files, at)
    return true
  }

  /** Stores pasted files as attachments and links them at the cursor; see {@link handleDrop}. */
  handlePaste(evt: unknown): boolean {
    const e = evt as ClipboardEvent
    const files = Array.from(e.clipboardData?.files ?? [])
    if (files.length === 0) return false
    e.preventDefault()
    markFileEventHandled(e)
    this.insertInBackground(files)
    return true
  }

  /** The two handlers above answer synchronously, so the upload's failure is reported here instead. */
  private insertInBackground(files: File[], at?: number): void {
    this.insert(files, at).catch((err: unknown) => {
      console.error('[PluginCompat] ClipboardManager could not insert the files', err)
      showToast('error', `${files.map((f) => f.name).join(', ')}: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  /**
   * Obsidian's `insertFiles`: stores each file as an attachment (the folder comes from the vault's attachment
   * setting) and inserts a link at the cursor, an embed for images, audio, video and PDFs.
   */
  async insertFiles(files: unknown): Promise<void> {
    await this.insert(Array.from((files ?? []) as ArrayLike<File>))
  }

  private async insert(list: File[], position?: number): Promise<void> {
    if (list.length === 0) return
    const sourcePath = (this.info as MarkdownViewMemberHost | null)?.file?.path
    const view = getActiveEditorView()
    if (!sourcePath || !view || view.state.field(editorInfoField, false)?.file?.path !== sourcePath) {
      throw new Error('ClipboardManager.insertFiles(): the note is not open in the editor, so there is no cursor to insert at.')
    }
    const app = this.app as {
      vault: { createBinary(path: string, data: ArrayBuffer): Promise<{ path: string }> }
      fileManager: {
        getAvailablePathForAttachment(name: string, sourcePath?: string): Promise<string>
        generateMarkdownLink(file: { path: string }, sourcePath: string): string
      }
    }
    let at = position ?? view.state.selection.main.from
    for (const file of list) {
      const path = await app.fileManager.getAvailablePathForAttachment(file.name, sourcePath)
      const created = await app.vault.createBinary(path, await file.arrayBuffer())
      const link = app.fileManager.generateMarkdownLink(created, sourcePath)
      const text = isEmbeddableFile(created.path) && !link.startsWith('!') ? `!${link}` : link
      view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length } })
      at += text.length
    }
  }
}
