/**
 * Live DOM registry for the file explorer's tree rows.
 *
 * Backs `workspace.getLeavesOfType('file-explorer')[0].view.fileItems` — real
 * Obsidian's supported (if undocumented) path for plugins that inject DOM
 * directly into a file/folder row instead of going through a public API.
 * Iconize (`obsidian-icon-folder`) is the primary known consumer: it looks up
 * `fileItems[path]`, then `titleEl.querySelector('.iconize-icon')` to decide
 * whether to insert its own icon element.
 *
 * Slatebase's tree is React-rendered. `titleEl` here is deliberately the
 * row's title `<button>` (see TreeNode.tsx), not a wrapper built specifically
 * for this — that button's own React children (icon, name, star) have a
 * stable count/order across re-renders, so React only ever touches the
 * specific child fibers it owns (e.g. a targeted text-node update). Anything
 * a plugin appends to the button as an extra child (an `.iconize-icon` span)
 * is invisible to React's reconciler and survives ordinary re-renders. It's
 * only lost when the row itself unmounts — a folder collapsing, a rename
 * (which changes the row's React `key`), or the file being deleted — at
 * which point `unregisterFileExplorerRow` below removes the stale entry, and
 * a plugin listening for the matching `vault`/`workspace` event (as Iconize
 * does for renames) is expected to re-apply its DOM on the new row.
 *
 * Known deviations from real Obsidian, worth keeping in mind when debugging:
 * - `fileItems` only contains rows currently mounted in the DOM (i.e. inside
 *   an expanded folder). Real Obsidian keeps the whole vault's file items
 *   resident regardless of expand state. Collapsing a folder here removes its
 *   descendants from `fileItems`, same as if they didn't exist yet.
 * - Rows are keyed by vault-relative path only, matching Obsidian's own
 *   single-vault `fileItems` shape. Slatebase's sidebar can show multiple
 *   vaults expanded at once; if two vaults share an overlapping path,
 *   whichever row (re-)registered most recently wins.
 *
 * @module file-explorer-dom-registry
 */

import type { TAbstractFile } from './types'
import { buildTFileFromPath, buildTFolderFromPath } from './plugin-event-bridge'

/** Obsidian's `FileItem` shape, as far as Slatebase emulates it. */
export interface FileExplorerFileItem {
  /** The TFile/TFolder this row represents. */
  file: TAbstractFile
  /** The row's title element — safe to append/query custom child elements into. */
  titleEl: HTMLElement
  /**
   * The inner content wrapper inside `titleEl` (icon + name, `.nav-*-title-content`
   * in TreeNode.tsx) — real Obsidian's `titleInnerEl`/`innerEl`. Plugins that
   * insert an icon via `titleEl.insertBefore(iconEl, titleInnerEl)` (Iconize's
   * `addAll()` reload path) rely on this to land the icon *before* the name;
   * without it, `insertBefore`'s reference-node argument is `undefined`, which
   * the DOM treats the same as `null` — i.e. "append at the end" — putting the
   * icon after the name instead of before it. `undefined` here (rename state,
   * no wrapper span in the DOM) mirrors that same fallback-to-append behavior
   * rather than passing `titleEl` itself, which `insertBefore` would reject.
   */
  titleInnerEl: HTMLElement | undefined
  /** The row's outer container element (its `<li>`). */
  selfEl: HTMLElement
  /**
   * The row's outermost element (`.tree-item`, wrapping the title and a folder's children) —
   * Obsidian's `FileItem.el`. Flexplorer toggles its `fp-hidden` class and tests whether a drop
   * target lies inside it.
   */
  el: HTMLElement
  /** Where a plugin may add its own children to the row (Obsidian's `FileItem.coverEl`): the title element. */
  coverEl: HTMLElement
  /** Obsidian's `FileItem.innerEl`: same element as `titleInnerEl`. */
  innerEl: HTMLElement | undefined
  /**
   * Folder rows only (Obsidian's `FolderItem.setCollapsed`): expands or collapses the folder by
   * clicking its title, the one way that goes through the explorer's own state. A row already in
   * the wanted state is left alone.
   */
  setCollapsed?: (collapsed: boolean, animate?: boolean) => void
}

const items = new Map<string, FileExplorerFileItem>()

/** Called by TreeNode when a file/folder row's title element mounts. */
export function registerFileExplorerRow(
  path: string,
  name: string,
  type: 'file' | 'directory',
  titleEl: HTMLElement,
): void {
  const selfEl = titleEl.closest('li') ?? titleEl
  const titleInnerEl = titleEl.querySelector<HTMLElement>('.tree-node-name-wrapper') ?? undefined
  const file: TAbstractFile = type === 'file' ? buildTFileFromPath(path) : buildTFolderFromPath(path, name)
  const el = titleEl.closest<HTMLElement>('.tree-item') ?? titleEl
  const item: FileExplorerFileItem = { file, titleEl, titleInnerEl, selfEl, el, coverEl: titleEl, innerEl: titleInnerEl }
  if (type === 'directory') {
    item.setCollapsed = (collapsed) => {
      if ((titleEl.getAttribute('aria-expanded') !== 'true') !== collapsed) titleEl.click()
    }
  }
  items.set(path, item)
}

/** Called by TreeNode when a file/folder row's title element unmounts. */
export function unregisterFileExplorerRow(path: string): void {
  items.delete(path)
}

/**
 * The rows of the currently selected file (Obsidian's `tree.selectedDoms`). Slatebase selects one
 * file at a time, so this is zero or one row; the selected row is the one carrying `is-active`.
 */
export function getSelectedFileExplorerItems(): Set<FileExplorerFileItem> {
  return new Set([...items.values()].filter((item) => item.titleEl.classList.contains('is-active')))
}

/**
 * Obsidian's `view.files`: which file a row element (`FileItem.el`) stands for. Only `get` and
 * `has` exist here; a row that is not mounted is unknown, as it is to `fileItems`.
 */
export function createFileForElementMap(): Pick<WeakMap<HTMLElement, TAbstractFile>, 'get' | 'has'> {
  const find = (el: HTMLElement): TAbstractFile | undefined => {
    for (const item of items.values()) if (item.el === el) return item.file
    return undefined
  }
  return { get: find, has: (el) => find(el) !== undefined }
}

/**
 * Obsidian's `view.navFileContainerEl`: the scrolling element that holds every row. Plugins hang
 * listeners and observers on it, so it is the live `.file-explorer-tree`, not a placeholder (unlike
 * `containerEl`, which a plugin may detach). `undefined` while the explorer is not mounted, which
 * Obsidian also does while its content is not built yet and plugins wait for.
 */
export function getFileExplorerContentEl(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>('.file-explorer-tree') ?? undefined
}

/** Direct Map access for internal callers (view construction, tests). */
export function getFileExplorerItemsMap(): ReadonlyMap<string, FileExplorerFileItem> {
  return items
}

/**
 * Builds the plugin-facing `fileItems` object. Backed live by the registry —
 * `fileItems[path]` always reflects whatever is currently mounted, not a
 * snapshot taken when this was constructed. Unknown paths read as
 * `undefined` rather than throwing, matching plain-object index access.
 */
export function createFileItemsProxy(): Record<string, FileExplorerFileItem | undefined> {
  return new Proxy({} as Record<string, FileExplorerFileItem | undefined>, {
    get(_target, prop) {
      if (typeof prop !== 'string') return undefined
      return items.get(prop)
    },
    has(_target, prop) {
      return typeof prop === 'string' && items.has(prop)
    },
    ownKeys() {
      return [...items.keys()]
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === 'string' && items.has(prop)) {
        return { enumerable: true, configurable: true, value: items.get(prop) }
      }
      return undefined
    },
  })
}

/** Test-only: clear all registered rows. */
export function clearFileExplorerDomRegistry(): void {
  items.clear()
}
