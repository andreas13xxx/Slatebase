/**
 * BasesViewPicker — the chooser of the "Bases: Change view" command: a small dialog listing the
 * views of the open base (type icon, name, current one marked), as Obsidian shows it. Arrow keys
 * move, Enter or a click selects, Escape closes.
 */

import { useEffect, useRef, useState } from 'react'
import type { BaseView } from '@slatebase/shared-contracts'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { useTranslation } from '../../i18n'
import { ViewTypeIcon } from './ViewTypeIcon'
import { viewTypeLabel } from './base-view-types'

export interface BasesViewPickerProps {
  views: BaseView[]
  /** Index of the view that is shown now; the list starts on it. */
  activeIndex: number
  onSelect: (index: number) => void
  onClose: () => void
}

export function BasesViewPicker({ views, activeIndex, onSelect, onClose }: BasesViewPickerProps) {
  const { t } = useTranslation()
  const [highlight, setHighlight] = useState(activeIndex)
  const listRef = useRef<HTMLUListElement>(null)
  const containerRef = useFocusTrap<HTMLDivElement>({ isActive: true, onEscape: onClose, returnFocusOnDeactivate: true })

  useEffect(() => { listRef.current?.focus() }, [])

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHighlight((h) => Math.min(h + 1, views.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Home') { e.preventDefault(); setHighlight(0) }
    else if (e.key === 'End') { e.preventDefault(); setHighlight(views.length - 1) }
    else if (e.key === 'Enter') { e.preventDefault(); onSelect(highlight) }
  }

  return (
    <div className="command-palette-overlay" role="presentation" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={containerRef} className="command-palette" role="dialog" aria-modal="true" aria-label={t('basesUi.pickView')}>
        <ul
          ref={listRef}
          className="command-palette-list"
          role="listbox"
          tabIndex={0}
          aria-label={t('basesUi.pickView')}
          aria-activedescendant={`bases-view-pick-${highlight}`}
          onKeyDown={handleKeyDown}
        >
          {views.map((view, i) => (
            <li
              key={i}
              id={`bases-view-pick-${i}`}
              className={`command-palette-item${i === highlight ? ' command-palette-item--selected' : ''}`}
              role="option"
              aria-selected={i === highlight}
              onClick={() => onSelect(i)}
              onMouseEnter={() => setHighlight(i)}
            >
              <span className="command-palette-item-name">
                <ViewTypeIcon type={view.type} />{' '}
                {view.name ?? viewTypeLabel(view.type)}
                {i === activeIndex ? ` (${t('basesUi.currentView')})` : ''}
              </span>
              <span className="command-palette-item-path">{viewTypeLabel(view.type)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
