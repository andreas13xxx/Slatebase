import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import React from 'react'
import { X } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { TabContext, useTabContext, type TabContextValue } from '../../state/tabContext'
import type { TabEntry } from '../../state/tabState'
import { getDisplayName } from '../../utils/fileIcons'

/** Width of one vertical title strip in px; must match `--stacked-tab-spine` in panes.css. */
export const STACKED_SPINE_WIDTH = 32

export interface StackedTabsProps {
  /** Called after a column was activated (e.g. to close an open settings page). */
  onActivate?: () => void
  /**
   * Renders the content of ONE tab. It runs inside a tab context that presents
   * that tab as the active one, so the unchanged `TabContent` shows it.
   */
  renderContent: () => ReactNode
}

/**
 * Stacked tabs of one pane, as in Obsidian ("Toggle stacked tabs"). Every tab is
 * an open column side by side: a vertical title strip followed by the tab's own
 * content. The row scrolls sideways; strips stick to the left and right edges so
 * a scrolled-away tab stays reachable. Must be rendered inside the pane's
 * `PaneTabProvider`.
 *
 * Each column gets its own tab context whose `activeTabId` is that column's tab,
 * so `TabContent`/`EditMode` render it unchanged. Dispatches still reach the
 * pane. Working in a column (click or focus) makes its tab the pane's active tab.
 */
export function StackedTabs({ onActivate, renderContent }: StackedTabsProps) {
  const { t } = useTranslation()
  const { tabState, tabDispatch } = useTabContext()
  const { tabs, activeTabId } = tabState
  const rowRef = useRef<HTMLDivElement>(null)

  // Bring the active column into view (switching from the tab list, quick switcher, …).
  useEffect(() => {
    if (!activeTabId) return
    const column = rowRef.current?.querySelector<HTMLElement>(`[data-stacked-tab-id="${CSS.escape(activeTabId)}"]`)
    column?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId])

  const activate = (tabId: string): void => {
    if (tabId !== activeTabId) tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId } })
    onActivate?.()
  }

  return (
    <div ref={rowRef} className="stacked-tabs" role="group" aria-label={t('splitPanes.stackedTabsLabel')}>
      {tabs.map((tab, index) => (
        <StackedColumn
          key={tab.id}
          tab={tab}
          index={index}
          count={tabs.length}
          isActive={tab.id === activeTabId}
          closeLabel={t('tabs.closeTabAriaLabel', { name: tab.fileName })}
          closeTitle={t('tabs.closeTab')}
          onActivate={() => activate(tab.id)}
          onClose={() => tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })}
          parent={{ tabState, tabDispatch }}
          renderContent={renderContent}
        />
      ))}
    </div>
  )
}

/** True if the event target is (inside) a strip's close button. */
function isCloseButton(target: EventTarget): boolean {
  return target instanceof Element && target.closest('.stacked-tabs__close') !== null
}

interface StackedColumnProps {
  tab: TabEntry
  index: number
  count: number
  isActive: boolean
  closeLabel: string
  closeTitle: string
  onActivate: () => void
  onClose: () => void
  parent: TabContextValue
  renderContent: () => ReactNode
}

function StackedColumn({ tab, index, count, isActive, closeLabel, closeTitle, onActivate, onClose, parent, renderContent }: StackedColumnProps) {
  const title = tab.filePath.startsWith('__') ? tab.fileName : getDisplayName(tab.fileName)
  const hasUnsaved = tab.editBuffer !== null && tab.editBuffer !== tab.content

  // A context that presents this column's tab as the active one.
  const value = useMemo<TabContextValue>(
    () => ({ tabState: { ...parent.tabState, activeTabId: tab.id }, tabDispatch: parent.tabDispatch }),
    [parent.tabState, parent.tabDispatch, tab.id],
  )

  // Sticky offsets: columns pile up at the left edge (in order) and the right edge (in reverse).
  const stickyStyle = {
    '--stacked-left': String(index),
    '--stacked-right': String(count - 1 - index),
  } as React.CSSProperties

  return (
    <div
      className={`stacked-tabs__column${isActive ? ' stacked-tabs__column--active' : ''}`}
      data-stacked-tab-id={tab.id}
      style={stickyStyle}
      // Capture runs on this column before the close button sees the event, so
      // the close button is excluded here: closing must not activate the tab first.
      onMouseDownCapture={(e) => { if (!isCloseButton(e.target)) onActivate() }}
      onFocusCapture={(e) => { if (!isCloseButton(e.target)) onActivate() }}
    >
      <div className="stacked-tabs__spine">
        {!tab.pinned && (
          <button
            type="button"
            className="stacked-tabs__close"
            aria-label={closeLabel}
            title={closeTitle}
            onClick={onClose}
          >
            <X size={12} />
          </button>
        )}
        <button
          type="button"
          aria-current={isActive ? 'true' : undefined}
          className="stacked-tabs__title"
          title={tab.filePath}
          aria-label={tab.filePath}
          onClick={onActivate}
        >
          {hasUnsaved ? `● ${title}` : title}
        </button>
      </div>
      <div className="stacked-tabs__content" role="region" aria-label={tab.filePath}>
        {React.createElement(TabContext.Provider, { value }, renderContent())}
      </div>
    </div>
  )
}
