/**
 * Bridge between leaves a plugin places in its own split (`createLeafInParent()` on a split
 * that is not part of Slatebase's layout, e.g. Hover Editor's popover) and the React side that
 * draws a note editor into them.
 *
 * Slatebase's editor is a React component, while the leaf lives in plugin-owned DOM. The leaf
 * registers its content element and file here; `components/PluginLeafEditors.tsx` renders an
 * editor into that element through a portal, so the editor is the real one (Live Preview,
 * auto-save, links) and the plugin's DOM keeps owning the frame around it.
 *
 * @module leaf-editor-bridge
 */
import type { EditorView } from '@codemirror/view'

/** One editor the React side should draw. */
export interface LeafEditorRequest {
  /** Leaf id (stable key). */
  leafId: string
  /** Element the editor is rendered into (the leaf view's `contentEl`). */
  el: HTMLElement
  /** Vault-relative path of the note. */
  filePath: string
  /** Gets the editor view once mounted, `null` when it goes away. */
  onViewChange(view: EditorView | null): void
  /** An internal link was clicked in the editor: open it in the same leaf. */
  onOpenLink(target: string): void
}

const requests = new Map<string, LeafEditorRequest>()
const listeners = new Set<() => void>()
let snapshot: LeafEditorRequest[] = []

function publish(): void {
  snapshot = [...requests.values()]
  for (const listener of listeners) listener()
}

/** Shows (or replaces) the editor of a leaf. */
export function mountLeafEditor(request: LeafEditorRequest): void {
  requests.set(request.leafId, request)
  publish()
}

/** Removes the editor of a leaf. */
export function unmountLeafEditor(leafId: string): void {
  const request = requests.get(leafId)
  if (!request) return
  requests.delete(leafId)
  request.onViewChange(null)
  publish()
}

/** Current requests; stable between changes (for `useSyncExternalStore`). */
export function getLeafEditors(): LeafEditorRequest[] {
  return snapshot
}

/** Subscribes to changes; returns the unsubscribe function. */
export function subscribeLeafEditors(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Test hook. */
export function __resetLeafEditorsForTests(): void {
  requests.clear()
  publish()
}
