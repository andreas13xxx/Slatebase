/**
 * BasesToolbarPopover — the toolbar button that opens a floating panel.
 */

import { memo, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'

export const Popover = memo(function Popover({
  label, title, badge, children,
}: { label: ReactNode; title: string; badge?: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) buttonRef.current?.focus()
  }, [])

  // Keyboard users land in the panel: its first control gets the focus when it opens.
  useEffect(() => {
    if (!open) return
    panelRef.current?.querySelector<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])')?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (rootRef.current && !rootRef.current.contains(t)) {
        // A column dropdown's list is portalled to the body (outside rootRef);
        // a click inside it must not close the panel.
        if (t instanceof Element && t.closest('.bases-tb__col-dd-list')) return
        // Blur first so a half-typed field commits before its panel unmounts.
        const active = document.activeElement
        if (active instanceof HTMLElement && rootRef.current.contains(active)) active.blur()
        setOpen(false)
      }
    }
    // Escape closes only the innermost overlay: while a column dropdown of this panel is open,
    // its own handler takes the key and the panel stays.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.bases-tb__col-dd-list')) return
      close(true)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, close])

  return (
    <div className="bases-tb__pop" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className={open || (badge ?? 0) > 0 ? 'bases-tb__btn bases-tb__btn--active' : 'bases-tb__btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={title}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        {(badge ?? 0) > 0 && <span className="bases-tb__badge">{badge}</span>}
        <span aria-hidden="true" className="bases-tb__caret">▾</span>
      </button>
      {open && (
        <div id={panelId} ref={panelRef} role="dialog" aria-label={title} className="bases-tb__panel">
          {children}
        </div>
      )}
    </div>
  )
})
