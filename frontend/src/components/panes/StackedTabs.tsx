import { useMemo, useRef, type ReactNode } from 'react'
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
 * Stacked tabs of one pane, as in Obsidian ("Toggle stacked tabs"). Every tab has
 * a vertical title strip; only the active tab is expanded and fills the remaining
 * width, all others show just their strip. Clicking a strip makes that tab the
 * active one. Must be rendered inside the pane's `PaneTabProvider`.
 *
 * The expanded column gets a tab context whose `activeTabId` is its tab, so
 * `TabContent`/`EditMode` render it unchanged. Dispatches still reach the pane.
 */
export function StackedTabs({ onActivate, renderContent }: StackedTabsProps) {
  const { t } = useTranslation()
  const { tabState, tabDispatch } = useTabContext()
  const { tabs, activeTabId } = tabState
  const rowRef = useRef<HTMLDivElement>(null)

  const activate = (tabId: string): void => {
    if (tabId !== activeTabId) tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId } })
    onActivate?.()
  }

  return (
    <div ref={rowRef} className="stacked-tabs" role="group" aria-label={t('splitPanes.stackedTabsLabel')}>
      {tabs.map((tab) => (
        <StackedColumn
          key={tab.id}
          tab={tab}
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

interface StackedColumnProps {
  tab: TabEntry
  isActive: boolean
  closeLabel: string
  closeTitle: string
  onActivate: () => void
  onClose: () => void
  parent: TabContextValue
  renderContent: () => ReactNode
}

function StackedColumn({ tab, isActive, closeLabel, closeTitle, onActivate, onClose, parent, renderContent }: StackedColumnProps) {
  const title = tab.filePath.startsWith('__') ? tab.fileName : getDisplayName(tab.fileName)
  const hasUnsaved = tab.editBuffer !== null && tab.editBuffer !== tab.content

  // A context that presents this column's tab as the active one.
  const value = useMemo<TabContextValue>(
    () => ({ tabState: { ...parent.tabState, activeTabId: tab.id }, tabDispatch: parent.tabDispatch }),
    [parent.tabState, parent.tabDispatch, tab.id],
  )

  return (
    <div
      className={`stacked-tabs__column${isActive ? ' stacked-tabs__column--active' : ''}`}
      data-stacked-tab-id={tab.id}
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
      {isActive && (
        <div className="stacked-tabs__content" role="region" aria-label={tab.filePath}>
          {React.createElement(TabContext.Provider, { value }, renderContent())}
        </div>
      )}
    </div>
  )
}
