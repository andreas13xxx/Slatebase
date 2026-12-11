import { useContext, useRef, useState, type ReactNode } from 'react'
import { TextCursor, MoreHorizontal, Columns2, Rows2, ArrowLeft, ArrowRight, ArrowUp, ArrowDown, X, PanelTopClose, Layers, ClipboardCopy } from 'lucide-react'
import { useTranslation } from '../i18n'
import { usePaneTree } from '../state/paneTreeContext'
import { AppContext } from '../state'
import { findPane, getActivePaneTabState, listPanes, type PaneNode } from '../state/paneTreeState'
import { splitActivePane, focusPaneInDirection } from './panes/pane-commands'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { NavigationControls } from './NavigationControls'
import { buildFileCommandItems, executeCoreCommand } from './file-command-menu'
import { copyNoteAsMarkdown, isMarkdownNotePath } from '../utils/copyNoteAsMarkdown'

const ICON_SIZE = 14

export interface EditorHeaderRowProps {
  /** Breadcrumb (or nothing) shown between the navigation buttons and the menu. */
  children?: ReactNode
  /** Hides the pane menu, e.g. while a settings page covers the panes. Default true. */
  showPaneMenu?: boolean
  /** Pane this row belongs to; the editor-menu button targets it. Defaults to the active pane. */
  paneId?: string
}

/** True if any tab of the pane holds edits that closing the pane would discard. */
function hasUnsavedTabs(pane: PaneNode): boolean {
  return pane.tabState.tabs.some((tab) => tab.editBuffer !== null && tab.editBuffer !== tab.content)
}

/**
 * Row below the tab bar: back/forward on the left, the breadcrumb in the
 * middle and a "…" menu with pane commands on the right.
 */
export function EditorHeaderRow({ children, showPaneMenu = true, paneId }: EditorHeaderRowProps) {
  const { t } = useTranslation()
  const { paneTree, paneTreeDispatch } = usePaneTree()
  // Optional context: the row also renders without an AppProvider (vault permissions then unknown).
  const vaults = useContext(AppContext)?.state.vaults
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)
  // ContextMenu closes on an outside mousedown, which includes this very button;
  // remember that it was open at press time so the click toggles instead of reopening.
  const wasOpenOnPressRef = useRef(false)

  const paneCount = listPanes(paneTree).length
  const activeTabState = getActivePaneTabState(paneTree)
  const activeTabId = activeTabState?.activeTabId ?? null
  // The editor menu only exists for a markdown tab in an editable mode, in a vault the user can write to.
  const editorPaneId = paneId ?? paneTree.activePaneId
  const editorTabState = findPane(paneTree, editorPaneId)?.tabState
  const editorTab = editorTabState?.tabs.find((tab) => tab.id === editorTabState.activeTabId)
  const vaultReadOnly = editorTab !== undefined && vaults?.find((v) => v.id === editorTab.vaultId)?.permission === 'read'
  const canOpenEditorMenu = editorTab !== undefined && editorTab.mode !== 'reading' && !vaultReadOnly
    && /\.(md|markdown)$/i.test(editorTab.filePath)

  /** The menu items are rebuilt on every render, so this sees the latest tree and unsaved edits. */
  function closeOthers() {
    const others = listPanes(paneTree).filter((p) => p.id !== paneTree.activePaneId)
    if (others.some(hasUnsavedTabs)) return
    for (const pane of others) paneTreeDispatch({ type: 'CLOSE_PANE', payload: { paneId: pane.id } })
  }

  function closeActivePane() {
    const active = findPane(paneTree, paneTree.activePaneId)
    if (!active || hasUnsavedTabs(active)) return
    paneTreeDispatch({ type: 'CLOSE_PANE', payload: { paneId: active.id } })
  }

  function buildItems(): ContextMenuItem[] {
    const multi = paneCount > 1
    const others = listPanes(paneTree).filter((p) => p.id !== paneTree.activePaneId)
    const activePane = findPane(paneTree, paneTree.activePaneId)
    // Closing a pane drops its tabs without a save prompt, so refuse while edits are pending.
    const canClosePane = multi && activePane !== null && !hasUnsavedTabs(activePane)
    const canCloseOthers = multi && !others.some(hasUnsavedTabs)
    const icon = (Icon: typeof X) => <Icon size={ICON_SIZE} />
    // The core commands act on the active pane's tab, so focus this pane first.
    const runForPane = (commandId: string): void => {
      paneTreeDispatch({ type: 'FOCUS_PANE', payload: { paneId: editorPaneId } })
      window.setTimeout(() => executeCoreCommand(commandId), 50)
    }
    const fileItems = editorTab && editorTab.filePath !== '__graph__' && !editorTab.filePath.startsWith('__view::') && !editorTab.filePath.startsWith('__webview::')
      ? buildFileCommandItems({ run: runForPane, markdown: isMarkdownNotePath(editorTab.filePath) })
      : []
    return [
      { id: 'copy-markdown', label: t('copyMarkdown.menuLabel'), icon: icon(ClipboardCopy), disabled: !editorTab || !isMarkdownNotePath(editorTab.filePath), run: () => { void copyNoteAsMarkdown(editorTab) } },
      { id: 'sep-copy', label: '', separator: true },
      { id: 'split-right', label: t('splitPanes.splitRight'), icon: icon(Columns2), disabled: !activeTabId, run: () => splitActivePane(paneTree, paneTreeDispatch, 'horizontal') },
      { id: 'split-down', label: t('splitPanes.splitDown'), icon: icon(Rows2), disabled: !activeTabId, run: () => splitActivePane(paneTree, paneTreeDispatch, 'vertical') },
      { id: 'stacked-tabs', label: t('splitPanes.stackedTabs'), icon: icon(Layers), checked: findPane(paneTree, editorPaneId)?.stacked === true, disabled: !activeTabId, run: () => paneTreeDispatch({ type: 'TOGGLE_PANE_STACKED', payload: { paneId: editorPaneId } }) },
      ...fileItems,
      { id: 'sep-focus', label: '', separator: true },
      { id: 'focus-left', label: t('splitPanes.focusLeft'), icon: icon(ArrowLeft), disabled: !multi, run: () => focusPaneInDirection(paneTree, paneTreeDispatch, 'left') },
      { id: 'focus-right', label: t('splitPanes.focusRight'), icon: icon(ArrowRight), disabled: !multi, run: () => focusPaneInDirection(paneTree, paneTreeDispatch, 'right') },
      { id: 'focus-up', label: t('splitPanes.focusUp'), icon: icon(ArrowUp), disabled: !multi, run: () => focusPaneInDirection(paneTree, paneTreeDispatch, 'up') },
      { id: 'focus-down', label: t('splitPanes.focusDown'), icon: icon(ArrowDown), disabled: !multi, run: () => focusPaneInDirection(paneTree, paneTreeDispatch, 'down') },
      { id: 'sep-close', label: '', separator: true },
      { id: 'close-pane', label: t('splitPanes.closePane'), icon: icon(X), disabled: !canClosePane, run: closeActivePane },
      { id: 'close-others', label: t('splitPanes.closeOtherPanes'), icon: icon(PanelTopClose), disabled: !canCloseOthers, run: closeOthers },
    ]
  }

  return (
    <div className="editor-header-row">
      <NavigationControls />
      <div className="editor-header-row__center">{children}</div>
      {showPaneMenu && (
      <>
      <button
        type="button"
        className="nav-controls-button editor-header-row__editor-menu"
        aria-label={t('splitPanes.editorMenuLabel')}
        title={t('splitPanes.editorMenuLabel')}
        disabled={!canOpenEditorMenu}
        onClick={() => window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action: 'showContextMenu', paneId: editorPaneId } }))}
      >
        <TextCursor size={16} />
      </button>
      <button
        type="button"
        className="nav-controls-button editor-header-row__menu"
        aria-label={t('splitPanes.menuLabel')}
        aria-haspopup="menu"
        aria-expanded={menuPos !== null}
        title={t('splitPanes.menuLabel')}
        onMouseDown={() => { wasOpenOnPressRef.current = menuPos !== null }}
        onClick={(e) => {
          const wasOpen = wasOpenOnPressRef.current
          wasOpenOnPressRef.current = false
          if (wasOpen) { setMenuPos(null); return }
          const r = e.currentTarget.getBoundingClientRect()
          setMenuPos({ x: r.right, y: r.bottom })
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      </>
      )}
      {showPaneMenu && menuPos && (
        <ContextMenu
          x={menuPos.x}
          y={menuPos.y}
          items={buildItems()}
          onClose={() => setMenuPos(null)}
          onSelect={() => setMenuPos(null)}
        />
      )}
    </div>
  )
}
