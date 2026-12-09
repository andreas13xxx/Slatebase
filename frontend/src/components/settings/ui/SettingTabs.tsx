import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import './SettingUI.css'

export interface SettingTab {
  /** Stable id of the tab. */
  id: string
  /** Visible tab label. */
  label: string
  /** Content of the tab (usually SettingSections). */
  content: ReactNode
}

export interface SettingTabsProps {
  tabs: SettingTab[]
  /** Accessible name of the tab list. */
  label: string
  /** Id of the tab shown first; defaults to the first tab. */
  initialTabId?: string
}

/**
 * SettingTabs — splits a long settings page into tabs (WAI-ARIA tabs pattern: arrow keys move, Home/End jump).
 * Only the selected tab's content is rendered.
 */
export function SettingTabs({ tabs, label, initialTabId }: SettingTabsProps) {
  const baseId = useId()
  const [selected, setSelected] = useState(initialTabId ?? tabs[0]?.id ?? '')
  const listRef = useRef<HTMLDivElement>(null)

  const current = tabs.find((tab) => tab.id === selected) ?? tabs[0]

  const focusTab = (id: string): void => {
    setSelected(id)
    listRef.current?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.focus()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const index = tabs.findIndex((tab) => tab.id === current?.id)
    if (index === -1) return
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    if (next === -1) return
    e.preventDefault()
    const target = tabs[next]
    if (target) focusTab(target.id)
  }

  if (!current) return null

  return (
    <div className="setting-tabs">
      <div ref={listRef} className="setting-tabs__list" role="tablist" aria-label={label} onKeyDown={handleKeyDown}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${baseId}-tab-${tab.id}`}
            data-tab-id={tab.id}
            aria-selected={tab.id === current.id}
            aria-controls={`${baseId}-panel`}
            tabIndex={tab.id === current.id ? 0 : -1}
            className="setting-tabs__tab"
            onClick={() => { setSelected(tab.id) }}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id={`${baseId}-panel`}
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-${current.id}`}
        className="setting-tabs__panel"
      >
        {current.content}
      </div>
    </div>
  )
}
