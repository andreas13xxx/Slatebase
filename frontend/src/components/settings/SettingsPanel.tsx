/**
 * SettingsPanel — Main container component for the unified settings panel.
 * A non-modal, movable and resizable window with sidebar navigation and content area: it does not dim the
 * app or trap focus, so the user keeps working in the document while it is open.
 * Uses CSS Container Queries for responsive layout (700px threshold).
 *
 * @module components/settings/SettingsPanel
 */

import { useTranslation } from '../../i18n'
import { useEffect, useLayoutEffect, useCallback } from 'react'
import React from 'react'
import { useAuthContext } from '../../state/authContext'
import { matchesShortcut } from '../../state/keybindingsStore'
import { useAppContext } from '../../state'
import { SettingsProvider } from '../../state/settingsContext'
import { SettingsSidebar } from './SettingsSidebar'
import { SettingsContent } from './SettingsContent'
import type { SettingsCategory, SettingsSection } from '../../state/settingsState'
import './SettingsPanel.css'

/** Phone layout (see SettingsPanel.css): the window is a full-screen sheet there and must not move or resize. */
const PHONE_QUERY = '(max-width: 767px)'
/** Part of the window that always stays inside the viewport, so it can be grabbed again. */
const MIN_VISIBLE_X = 80
const MIN_VISIBLE_Y = 40

function isPhoneLayout(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
}

/**
 * Pins the window at its current place and size (fixed, in px) so dragging and the native resize grip both
 * work from the top-left corner. Position and size are written straight to the element: they change on every
 * pointer move and nothing else in the app needs them, so React state would only add renders.
 */
function pinInPlace(el: HTMLElement): void {
  const rect = el.getBoundingClientRect()
  if (rect.width === 0 || rect.height === 0) return
  el.style.position = 'fixed'
  el.style.margin = '0'
  el.style.width = `${rect.width}px`
  el.style.height = `${rect.height}px`
  el.style.left = `${rect.left}px`
  el.style.top = `${rect.top}px`
}

/** Keeps a pinned window inside the viewport (never larger than it, header always reachable). */
function clampIntoViewport(el: HTMLElement): void {
  if (el.style.position !== 'fixed') return
  const width = Math.min(el.offsetWidth, window.innerWidth)
  const height = Math.min(el.offsetHeight, window.innerHeight)
  el.style.width = `${width}px`
  el.style.height = `${height}px`
  const left = Number.parseFloat(el.style.left) || 0
  const top = Number.parseFloat(el.style.top) || 0
  el.style.left = `${Math.min(Math.max(left, MIN_VISIBLE_X - width), Math.max(0, window.innerWidth - MIN_VISIBLE_X))}px`
  el.style.top = `${Math.min(Math.max(top, 0), Math.max(0, window.innerHeight - MIN_VISIBLE_Y))}px`
}

/**
 * Props for the SettingsPanel component.
 */
export interface SettingsPanelProps {
  /** Whether the panel is visible. */
  open: boolean
  /** Callback to close the panel. */
  onClose: () => void
  /** Optional initial navigation for deep-links. */
  initialNav?: { category: SettingsCategory; section: SettingsSection }
}

/**
 * Unified settings panel that provides a categorized sidebar navigation
 * with an embedded content area. Wraps children in a SettingsProvider
 * for navigation state management.
 *
 * Features:
 * - Container-query-based responsive layout (sidebar left vs. stacked mobile)
 * - Ctrl+, keyboard shortcut registration
 * - Escape key closes it while focus is inside
 * - ARIA landmark roles for accessibility
 *
 * @param props - Component props
 */
export function SettingsPanel({ open, onClose, initialNav }: SettingsPanelProps) {
  const { t } = useTranslation()
  const { authState } = useAuthContext()
  const { state: appState } = useAppContext()

  // Non-modal: no backdrop, no focus trap, clicks reach the document underneath, so the user keeps
  // working while settings are open. The window is movable (header) and resizable (corner grip).
  const containerRef = React.useRef<HTMLDivElement | null>(null)

  // Move focus into the window when it opens. On close, hand focus back only if it is still inside the
  // window (or lost): the user may be working in the editor by then, and must not be pulled away from it.
  // The element to return to is read in a layout effect: child effects (the section heading takes focus) run
  // before this component's passive effects and would otherwise be mistaken for the previous focus.
  const previousFocusRef = React.useRef<Element | null>(null)
  useLayoutEffect(() => {
    if (open) previousFocusRef.current = document.activeElement
  }, [open])
  useEffect(() => {
    if (!open) return undefined
    const previous = previousFocusRef.current
    const el = containerRef.current
    el?.focus()
    return () => {
      const active = document.activeElement
      const focusLost = active === null || active === document.body || (el?.contains(active) ?? false)
      if (focusLost && previous instanceof HTMLElement) previous.focus()
    }
  }, [open])

  // Pin the window in place while open (not on the phone sheet) and keep it on screen when the browser shrinks.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!open || !el || isPhoneLayout()) return undefined
    pinInPlace(el)
    const onResize = (): void => { clampIntoViewport(el) }
    window.addEventListener('resize', onResize)
    return () => { window.removeEventListener('resize', onResize) }
  }, [open])

  // Escape closes the window while focus is inside it, unless an inner control (dropdown, dialog) handled it.
  const handlePanelKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.stopPropagation()
        onClose()
      }
    },
    [onClose],
  )

  // Drag the window by its header (primary pointer only, not on the phone sheet).
  const handleHeaderPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const el = containerRef.current
      if (!el || e.button !== 0 || !e.isPrimary || isPhoneLayout()) return
      if ((e.target as HTMLElement).closest('button')) return
      pinInPlace(el)
      const rect = el.getBoundingClientRect()
      const offsetX = e.clientX - rect.left
      const offsetY = e.clientY - rect.top
      const header = e.currentTarget
      header.setPointerCapture(e.pointerId)

      const onMove = (ev: PointerEvent) => {
        el.style.left = `${ev.clientX - offsetX}px`
        el.style.top = `${ev.clientY - offsetY}px`
        clampIntoViewport(el)
      }
      const onUp = () => {
        header.removeEventListener('pointermove', onMove)
        header.removeEventListener('pointerup', onUp)
        header.removeEventListener('pointercancel', onUp)
      }
      header.addEventListener('pointermove', onMove)
      header.addEventListener('pointerup', onUp)
      header.addEventListener('pointercancel', onUp)
    },
    [containerRef],
  )

  const isAdmin = authState.user?.role === 'admin'

  const vaults = appState.vaults
    .filter(v => v.permission === 'owner')
    .map(v => ({ id: v.id, name: v.name }))

  // Global Ctrl+, shortcut registration
  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if (matchesShortcut('slatebase:open-settings', e)) {
        e.preventDefault()
        if (!open) {
          // The parent component is responsible for opening the panel.
          // This effect handles the case where the panel is already open — focus it.
          return
        }
        // Panel is already open — focus it
        containerRef.current?.focus()
      }
    }

    document.addEventListener('keydown', handleGlobalKeyDown)
    return () => {
      document.removeEventListener('keydown', handleGlobalKeyDown)
    }
  }, [open, containerRef])

  if (!open) {
    return null
  }

  return (
    <div className="settings-panel-overlay">
      <div
        className="settings-panel"
        ref={containerRef}
        role="dialog"
        aria-modal="false"
        aria-label={t('settingsUi.settings')}
        tabIndex={-1}
        onKeyDown={handlePanelKeyDown}
      >
        <header
          className="settings-panel-header"
          onPointerDown={handleHeaderPointerDown}
        >
          <h1 className="settings-panel-title">{t('settingsUi.settings')}</h1>
          <button
            className="settings-panel-close-btn"
            onClick={onClose}
            aria-label={t('settingsUi.closeSettings')}
            type="button"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </header>

        <SettingsProvider isAdmin={isAdmin} vaults={vaults}>
          <SettingsPanelLayout initialNav={initialNav} />
        </SettingsProvider>
      </div>
    </div>
  )
}

/**
 * Props for the internal layout component.
 */
interface SettingsPanelLayoutProps {
  /** Optional initial navigation for deep-links. */
  initialNav?: { category: SettingsCategory; section: SettingsSection }
}

/**
 * Internal layout component that renders the sidebar and content
 * within the SettingsProvider context.
 * Separated so it can access SettingsContext via hooks.
 */
function SettingsPanelLayout({ initialNav }: SettingsPanelLayoutProps) {
  const { t } = useTranslation()
  // Narrow layout (panel < 700px) is master-detail: the navigation first, then the chosen section
  // with a back button. `true` = navigation shown. The wide layout shows both and ignores this.
  const [mobileNavOpen, setMobileNavOpen] = React.useState(initialNav === undefined)

  const handleMobileToggle = useCallback(() => {
    setMobileNavOpen((prev) => !prev)
  }, [])

  // Back from a section: the button that had focus is gone, so put focus on the navigation.
  const sawContent = React.useRef(false)
  useEffect(() => {
    if (!mobileNavOpen) {
      sawContent.current = true
      return
    }
    if (!sawContent.current) return
    sawContent.current = false
    const sidebar = document.getElementById('settings-sidebar')
    const target = sidebar?.querySelector<HTMLElement>('[aria-current="page"], [aria-current="true"], button')
    target?.focus()
  }, [mobileNavOpen])

  const handleNavSelect = useCallback(() => {
    setMobileNavOpen(false)
  }, [])

  return (
    <div className="settings-panel-layout">
      <button
        className="settings-panel-mobile-toggle"
        onClick={handleMobileToggle}
        aria-expanded={mobileNavOpen}
        aria-controls="settings-sidebar"
        type="button"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <polyline points="15 18 9 12 15 6" />
        </svg>
        {t('settingsUi.navigation')}
      </button>

      <aside
        id="settings-sidebar"
        className="settings-panel-sidebar"
        role="navigation"
        aria-label={t('settingsUi.settingsNav')}
        data-mobile-open={String(mobileNavOpen)}
      >
        <SettingsSidebar onNavSelect={handleNavSelect} initialNav={initialNav} />
      </aside>

      <section
        className="settings-panel-content"
        data-mobile-nav-open={String(mobileNavOpen)}
        role="main"
        aria-label={t('settingsUi.settingsContent')}
      >
        <SettingsContent />
      </section>
    </div>
  )
}
