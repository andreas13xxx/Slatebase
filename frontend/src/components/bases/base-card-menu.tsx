/**
 * Right-click menu shared by the Bases card surfaces (Kanban board, card grid):
 * open, rename, move, delete, bookmark and the like for the note a card stands for.
 * Rename, move and delete go through the File Explorer's own flows, so tree, tabs
 * and bookmarks are updated the same way as everywhere else.
 */
import { warnFailure } from '../../utils/reportFailure'
import { translateNow } from '../../i18n'
import { createElement, useCallback, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react'
import { ExternalLink, PanelRight, Pencil, FolderInput, Trash2, Bookmark, BookmarkMinus, FolderOpen, Link } from 'lucide-react'
import { ContextMenu } from '../ContextMenu'
import type { ContextMenuItem } from '../ContextMenu'
import * as favoritesStore from '../../state/favoritesStore'
import { revealInExplorer, renameInExplorer, deleteInExplorer, moveInExplorer } from '../../state/fileNavigation'
import { requestOpenInSplit } from '../../state/openInSplitBridge'
import { copyLinkWithFeedback } from '../../deep-link/copyDeepLink'
import { buildTFileFromPath } from '../../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../../plugins/compat/plugin-menu-bridge'

const ICON_SIZE = 14

interface MenuState {
  x: number
  y: number
  path: string
}

/** Builds the menu entries for one card. Pure apart from the callbacks it wires up. */
export function buildCardMenuItems(
  vaultId: string,
  path: string,
  onOpenNote: (path: string) => void,
  readOnly: boolean,
): ContextMenuItem[] {
  const fileName = path.split('/').pop() ?? path
  const bookmarked = favoritesStore.isFavorite(vaultId, path)
  const items: ContextMenuItem[] = [
    { id: 'open-tab', label: translateNow('basesUi.menuOpenTab'), icon: createElement(ExternalLink, { size: ICON_SIZE }), run: () => onOpenNote(path) },
    {
      id: 'open-split',
      label: translateNow('basesUi.menuOpenSplit'),
      icon: createElement(PanelRight, { size: ICON_SIZE }),
      run: () => requestOpenInSplit(vaultId, path, fileName),
    },
    { id: 'sep-edit', label: '', separator: true },
    { id: 'rename', label: translateNow('basesUi.menuRename'), icon: createElement(Pencil, { size: ICON_SIZE }), disabled: readOnly, run: () => renameInExplorer(path) },
    { id: 'move', label: translateNow('basesUi.menuMove'), icon: createElement(FolderInput, { size: ICON_SIZE }), disabled: readOnly, run: () => moveInExplorer(path) },
    { id: 'delete', label: translateNow('basesUi.menuDelete'), icon: createElement(Trash2, { size: ICON_SIZE }), disabled: readOnly, run: () => deleteInExplorer(path) },
    { id: 'sep-more', label: '', separator: true },
    {
      id: 'bookmark',
      label: bookmarked ? translateNow('basesUi.menuUnbookmark') : translateNow('basesUi.menuBookmark'),
      icon: createElement(bookmarked ? BookmarkMinus : Bookmark, { size: ICON_SIZE }),
      run: () => (bookmarked ? favoritesStore.remove(vaultId, path) : favoritesStore.add(vaultId, path)),
    },
    { id: 'reveal', label: translateNow('basesUi.menuReveal'), icon: createElement(FolderOpen, { size: ICON_SIZE }), run: () => revealInExplorer(path) },
    { id: 'copy-link', label: translateNow('basesUi.menuCopyLink'), icon: createElement(Link, { size: ICON_SIZE }), run: () => { void copyLinkWithFeedback(vaultId, path) } },
  ]
  items.push(...buildPluginMenuItems('file-menu', [buildTFileFromPath(path), 'bases-card'], 'bases-card-plugin-menu'))
  return items
}

/** The view's own entries first, then a separator and the shared card entries. */
function withExtraItems(extra: ContextMenuItem[], base: ContextMenuItem[]): ContextMenuItem[] {
  return extra.length > 0 ? [...extra, { id: 'sep-view', label: '', separator: true }, ...base] : base
}

/**
 * Returns `openMenu` (attach as `onContextMenu` of a card) and the `menu` element
 * to render once in the view. Does nothing without a `vaultId`.
 */
export function useCardContextMenu(
  vaultId: string | undefined,
  onOpenNote: (path: string) => void,
  readOnly = false,
  /** View-specific entries shown first (a Kanban board's "Move to column"), built for the card's path. */
  extraItems?: (path: string) => ContextMenuItem[],
): { openMenu: (e: ReactMouseEvent, path: string) => void; menu: ReactElement | null } {
  const [state, setState] = useState<MenuState | null>(null)
  const openMenu = useCallback(
    (e: ReactMouseEvent, path: string) => {
      if (!vaultId) return
      e.preventDefault()
      setState({ x: e.clientX, y: e.clientY, path })
    },
    [vaultId],
  )
  const menu = state && vaultId
    ? (
      <ContextMenu
        x={state.x}
        y={state.y}
        items={withExtraItems(extraItems?.(state.path) ?? [], buildCardMenuItems(vaultId, state.path, onOpenNote, readOnly))}
        onClose={() => setState(null)}
        // Every card-menu item carries its own `run`; an id-only item would be a bug, so it is logged.
        onSelect={(id) => warnFailure('bases', new Error(`card menu item "${id}" has no action`))}
      />
    )
    : null
  return { openMenu, menu }
}
