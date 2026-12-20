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
import { debugOnce, warnNoOp } from './log'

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

  handleDragOver(_evt: unknown): void {
    warnNoOp('ClipboardManager', 'handleDragOver', 'The editor handles drags itself; the call has no effect.')
  }

  handleDrop(_evt: unknown): boolean {
    warnNoOp('ClipboardManager', 'handleDrop', 'The editor handles drops itself; the call has no effect.')
    return false
  }

  handlePaste(_evt: unknown): boolean {
    warnNoOp('ClipboardManager', 'handlePaste', 'The editor handles paste itself; the call has no effect.')
    return false
  }

  insertFiles(_files: unknown): Promise<void> {
    warnNoOp('ClipboardManager', 'insertFiles', 'Files are inserted through the editor paste/drop handlers; the call has no effect.')
    return Promise.resolve()
  }
}
