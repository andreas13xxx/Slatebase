/**
 * Builds the tab-header right-click context menu.
 *
 * Fires `file-menu` with `source: 'tab-header'` for regular file tabs so
 * plugins can extend it exactly as they would in real Obsidian (Obsidian
 * fires `file-menu` for the tab-header menu too, not a separate event).
 *
 * @module tab-context-menu
 */
import { createElement } from 'react'
import { translateNow } from '../i18n'
import { X, CopyX, ClipboardCopy, PanelRightClose, FolderOpen, Link, Pencil, Trash2, Pin, PinOff, ArrowLeft, ArrowRight, PanelRight } from 'lucide-react'
import type { ContextMenuItem } from './ContextMenu'
import type { TabEntry } from '../state/tabState'
import type { TabAction } from '../state/tabState'
import { buildTFileFromPath } from '../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { copyLinkWithFeedback } from '../deep-link/copyDeepLink'
import { copyNoteAsMarkdown, isMarkdownNotePath } from '../utils/copyNoteAsMarkdown'
import { buildFileCommandItems, executeCoreCommand } from './file-command-menu'
import { revealInExplorer, renameInExplorer, deleteInExplorer } from '../state/fileNavigation'

const VIEW_PATH_PREFIX = '__view::'
const ICON_SIZE = 14

/** Where the tab sits in its bar and which panes it could move to: the menu counterpart of dragging it. */
export interface TabMoveOptions {
  index: number
  /** Neighbouring tabs: a tab does not jump across the pinned/unpinned boundary. */
  prev?: TabEntry
  next?: TabEntry
  labels: { left: string; right: string; otherPane: string; pane: (n: number) => string }
  /** Other panes the tab can be moved into; empty without a split. */
  otherPanes: Array<{ id: string; number: number }>
  moveToPane: (toPaneId: string) => void
}

export function buildTabContextMenuItems(
  tab: TabEntry,
  isLastTab: boolean,
  tabDispatch: (action: TabAction) => void,
  move?: TabMoveOptions,
): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    {
      id: 'toggle-pin',
      label: tab.pinned ? translateNow('commonUi.c_tm_unpin') : translateNow('commonUi.c_tm_pin'),
      icon: createElement(tab.pinned ? PinOff : Pin, { size: ICON_SIZE }),
      run: () => tabDispatch({ type: 'TOGGLE_PIN', payload: { tabId: tab.id } }),
    },
    { id: 'sep-pin', label: '', separator: true },
    { id: 'close', label: translateNow('commonUi.c_tm_close'), icon: createElement(X, { size: ICON_SIZE }), run: () => tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } }) },
    { id: 'close-others', label: translateNow('commonUi.c_tm_closeOthers'), icon: createElement(CopyX, { size: ICON_SIZE }), run: () => tabDispatch({ type: 'CLOSE_OTHER_TABS', payload: { tabId: tab.id } }) },
    {
      id: 'close-to-right',
      label: translateNow('commonUi.c_tm_closeRight'),
      icon: createElement(PanelRightClose, { size: ICON_SIZE }),
      disabled: isLastTab,
      run: () => tabDispatch({ type: 'CLOSE_TABS_TO_RIGHT', payload: { tabId: tab.id } }),
    },
  ]

  if (move) {
    const { index, prev, next, labels, otherPanes, moveToPane } = move
    items.push(
      { id: 'sep-move', label: '', separator: true },
      {
        id: 'move-left',
        label: labels.left,
        icon: createElement(ArrowLeft, { size: ICON_SIZE }),
        disabled: index === 0 || (!tab.pinned && prev?.pinned === true),
        run: () => tabDispatch({ type: 'REORDER_TABS', payload: { fromIndex: index, toIndex: index - 1 } }),
      },
      {
        id: 'move-right',
        label: labels.right,
        icon: createElement(ArrowRight, { size: ICON_SIZE }),
        disabled: isLastTab || (tab.pinned && next?.pinned !== true),
        run: () => tabDispatch({ type: 'REORDER_TABS', payload: { fromIndex: index, toIndex: index + 1 } }),
      },
      ...otherPanes.map((pane) => ({
        id: `move-to-pane-${pane.id}`,
        label: otherPanes.length === 1 ? labels.otherPane : labels.pane(pane.number),
        icon: createElement(PanelRight, { size: ICON_SIZE }),
        run: () => moveToPane(pane.id),
      })),
    )
  }

  const isRegularFile = tab.filePath !== '__graph__' && !tab.filePath.startsWith(VIEW_PATH_PREFIX) && !tab.filePath.startsWith('__webview::')
  if (!isRegularFile) return items

  items.push(
    { id: 'sep-file-ops', label: '', separator: true },
    { id: 'reveal', label: translateNow('commonUi.c_tm_reveal'), icon: createElement(FolderOpen, { size: ICON_SIZE }), run: () => revealInExplorer(tab.filePath) },
    { id: 'copy-link', label: translateNow('commonUi.c_tm_copyLink'), icon: createElement(Link, { size: ICON_SIZE }), run: () => { void copyLinkWithFeedback(tab.vaultId, tab.filePath) } },
    ...(isMarkdownNotePath(tab.filePath)
      ? [{ id: 'copy-markdown', label: translateNow('copyMarkdown.menuLabel'), icon: createElement(ClipboardCopy, { size: ICON_SIZE }), run: () => { void copyNoteAsMarkdown(tab) } }]
      : []),
    { id: 'rename', label: translateNow('commonUi.c_tm_rename'), icon: createElement(Pencil, { size: ICON_SIZE }), run: () => renameInExplorer(tab.filePath) },
    { id: 'delete', label: translateNow('commonUi.c_tm_delete'), icon: createElement(Trash2, { size: ICON_SIZE }), run: () => deleteInExplorer(tab.filePath) },
  )

  // The core commands act on the active tab, so activate this one first and
  // give React a tick to hand the new tab to the command handlers.
  const runForTab = (commandId: string): void => {
    tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: tab.id } })
    window.setTimeout(() => executeCoreCommand(commandId), 50)
  }
  items.push(...buildFileCommandItems({ run: runForTab, markdown: isMarkdownNotePath(tab.filePath) }))

  const file = buildTFileFromPath(tab.filePath)
  items.push(...buildPluginMenuItems('file-menu', [file, 'tab-header'], 'tab-header-plugin-menu'))

  return items
}
