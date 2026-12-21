/**
 * ColumnDropdown — a column picker with a per-option type icon AND the column's
 * technical id shown next to its plain-language label. A custom dropdown rather
 * than a native `<select>`, which can render neither. Shared by the Bases Sort /
 * Group panels (BasesToolbar) and the Filter editor (BasesFilterEditor), so the
 * three pickers look and behave identically.
 *
 * Kept in its own module (not a component file) so the component files stay
 * single-export for react-refresh, and so both consumers import one copy.
 */

import { useTranslation } from '../../i18n'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check } from 'lucide-react'
import { rowValueKey } from '@slatebase/shared-contracts'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import type { ColumnChoice } from './base-edit'
import { ColumnTypeIcon } from './base-column-icon'

/** A column choice's label plus its technical id in a muted font (unless equal). */
export function ColumnOptionText({ choice }: { choice: ColumnChoice }): ReactNode {
  return (
    <>
      <span className="bases-tb__col-label">{choice.label}</span>
      {choice.label !== choice.id && <span className="bases-tb__col-id">{choice.id}</span>}
    </>
  )
}

export interface ColumnDropdownProps {
  doc: BaseDocument
  rows: BaseRow[]
  columns: ColumnChoice[]
  value: string
  onChange: (id: string) => void
  label: string
  disabled: boolean
  /** When true, offer a "none" entry that emits ''. */
  allowEmpty?: boolean
  emptyLabel?: string
}

export function ColumnDropdown({
  doc, rows, columns, value: rawValue, onChange, label, disabled, allowEmpty, emptyLabel,
}: ColumnDropdownProps): ReactNode {
  const { t } = useTranslation()
  // A stored `note.status` is the same column as the offered `status`.
  const value = rawValue === '' ? '' : rowValueKey(rawValue)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState<CSSProperties>({})
  const listId = useId()

  // The list is rendered into a body-level portal with position:fixed so no
  // scrolling/overflow-clipping ancestor (e.g. the Filter panel's scroll box)
  // can clip it. Position it flush under the button, flipping up when there's
  // no room below.
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return
    const reposition = () => {
      const btn = btnRef.current
      if (!btn) return
      const r = btn.getBoundingClientRect()
      const below = window.innerHeight - r.bottom
      const flipUp = below < 280 && r.top > below
      setPos(flipUp
        ? { bottom: window.innerHeight - r.top + 2, left: r.left, minWidth: r.width }
        : { top: r.bottom + 2, left: r.left, minWidth: r.width })
    }
    reposition()
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    return () => {
      window.removeEventListener('scroll', reposition, true)
      window.removeEventListener('resize', reposition)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (rootRef.current?.contains(t)) return
      if (listRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      btnRef.current?.focus()
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  // The list is portalled to the end of <body>, so Tab would never reach it: move the focus to
  // the selected (else the first) option when it opens; ↑/↓, Home and End move between options.
  useEffect(() => {
    if (!open) return
    const list = listRef.current
    const options = list ? Array.from(list.querySelectorAll<HTMLButtonElement>('.bases-tb__col-dd-opt')) : []
    const selectedIndex = options.findIndex((o) => o.closest('[aria-selected="true"]'))
    options[selectedIndex >= 0 ? selectedIndex : 0]?.focus()
  }, [open])
  const handleListKey = (e: ReactKeyboardEvent<HTMLUListElement>) => {
    const options = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('.bases-tb__col-dd-opt'))
    const current = options.indexOf(document.activeElement as HTMLButtonElement)
    let next = -1
    if (e.key === 'ArrowDown') next = Math.min(options.length - 1, current + 1)
    else if (e.key === 'ArrowUp') next = Math.max(0, current - 1)
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = options.length - 1
    else if (e.key === 'Tab') { setOpen(false); btnRef.current?.focus(); return }
    if (next < 0) return
    e.preventDefault()
    options[next]?.focus()
  }

  const selected = columns.find((c) => c.id === value)
  const selectedLabel = value === '' ? (emptyLabel ?? '—') : (selected?.label ?? value)

  return (
    <div className="bases-tb__col-dd" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className="bases-tb__select bases-tb__col-dd-btn"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        {value !== '' && <ColumnTypeIcon doc={doc} col={value} rows={rows} />}
        <span className="bases-tb__col-dd-selected">{selectedLabel}</span>
      </button>
      {open && createPortal(
        <ul ref={listRef} id={listId} role="listbox" aria-label={label} className="bases-tb__col-dd-list" style={pos} onKeyDown={handleListKey}>
          {allowEmpty && (
            <li role="option" aria-selected={value === ''}>
              <button type="button" className="bases-tb__col-dd-opt" onClick={() => { onChange(''); setOpen(false) }}>
                {value === '' ? <Check size={13} aria-hidden="true" className="bases-tb__col-dd-check" /> : <span className="bases-tb__col-dd-check" aria-hidden="true" />}
                <span className="bases-tb__col-label">{emptyLabel ?? t('basesUi.none')}</span>
              </button>
            </li>
          )}
          {/* An unknown current value (not in the list) stays selectable so it isn't silently dropped. */}
          {value !== '' && !selected && (
            <li role="option" aria-selected>
              <button type="button" className="bases-tb__col-dd-opt" onClick={() => setOpen(false)}>
                <Check size={13} aria-hidden="true" className="bases-tb__col-dd-check" />
                <ColumnTypeIcon doc={doc} col={value} rows={rows} />
                <span className="bases-tb__col-label">{value}</span>
              </button>
            </li>
          )}
          {columns.map((c) => (
            <li key={c.id} role="option" aria-selected={c.id === value}>
              <button type="button" className="bases-tb__col-dd-opt" onClick={() => { onChange(c.id); setOpen(false) }}>
                {c.id === value ? <Check size={13} aria-hidden="true" className="bases-tb__col-dd-check" /> : <span className="bases-tb__col-dd-check" aria-hidden="true" />}
                <ColumnTypeIcon doc={doc} col={c.id} rows={rows} />
                <ColumnOptionText choice={c} />
              </button>
            </li>
          ))}
        </ul>,
        document.body,
      )}
    </div>
  )
}
