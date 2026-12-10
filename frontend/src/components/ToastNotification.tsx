import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from '../i18n'
import { X, Info, CheckCircle, AlertTriangle, XCircle } from 'lucide-react'
import { splitToastStack, trimToastQueue } from './toast-queue'
import './ToastNotification.css'

/** Toast notification variant. */
export type ToastVariant = 'info' | 'success' | 'warning' | 'error'

/** A single toast item in the queue. */
export interface ToastItem {
  id: string
  variant: ToastVariant
  message: string
  createdAt: number
  /** Auto-dismiss delay in ms; 0 means stay until dismissed programmatically or by the user. */
  duration: number
  /**
   * A caller-owned element to mount as the toast body instead of `message`.
   *
   * Obsidian's `Notice` exposes its `messageEl` and plugins build into it after
   * construction — a progress line they keep rewriting, a spinner, a link. That
   * only works if the element they hold is the one on screen, so the shim passes
   * its `messageEl` here and React mounts that exact node. `message` stays the
   * plain-text fallback for every other caller.
   */
  messageEl?: HTMLElement
}

// Module-level event system for adding/updating/dismissing toasts from anywhere.
// The id is minted here (not inside the component) so callers — notably the
// Obsidian `Notice` compat shim, which must hand a stable id back to the
// plugin for `notice.hide()` — get it back synchronously from `showToast()`.
type ToastListener = (toast: Omit<ToastItem, 'createdAt'>) => void
let addToastListener: ToastListener | null = null
type ToastUpdateListener = (id: string, message: string) => void
let updateToastListener: ToastUpdateListener | null = null
type ToastDismissListener = (id: string) => void
let dismissToastListener: ToastDismissListener | null = null

let nextToastId = 0

/**
 * Add a toast notification from anywhere in the app.
 * Returns the toast's id — pass it to `updateToastMessage()`/`dismissToast()`
 * to change or close this specific toast later.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function showToast(
  variant: ToastVariant,
  message: string,
  duration = AUTO_DISMISS_MS,
  messageEl?: HTMLElement,
): string {
  const id = `toast-${nextToastId++}`
  addToastListener?.({ id, variant, message, duration, ...(messageEl ? { messageEl } : {}) })
  return id
}

/** Replace the message of an already-shown toast in place, without spawning a new one. */
// eslint-disable-next-line react-refresh/only-export-components
export function updateToastMessage(id: string, message: string): void {
  updateToastListener?.(id, message)
}

/** Dismiss a specific toast immediately (cancels its auto-dismiss timer first, if any). */
// eslint-disable-next-line react-refresh/only-export-components
export function dismissToast(id: string): void {
  dismissToastListener?.(id)
}

/**
 * Maximum number of notices waiting in the queue. Notices show one at a time, so a burst (a plugin
 * that notices in a loop) would otherwise keep the screen busy for minutes; beyond this the oldest
 * waiting timed notices are dropped.
 */
const MAX_QUEUED_TOASTS = 20

/** Default auto-dismiss duration in milliseconds. */
const AUTO_DISMISS_MS = 5000

/** Fade-out animation duration in milliseconds. */
const FADE_OUT_MS = 300

/** Map variant to its Lucide icon component. */
const VARIANT_ICONS = {
  info: Info,
  success: CheckCircle,
  warning: AlertTriangle,
  error: XCircle,
} as const

/**
 * Host a caller-owned DOM node inside the React tree.
 *
 * The node is appended rather than copied, so later mutations by whoever owns
 * it (a plugin holding `Notice.messageEl`) show up without React re-rendering.
 * React never touches the child, which is why the wrapper is empty on its own.
 */
function MountedNode({ node, className }: { node: HTMLElement; className: string }) {
  const hostRef = useRef<HTMLSpanElement | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    host.appendChild(node)
    // Detach on unmount so the same element can be re-mounted if the owner
    // shows it again, instead of being torn out of a live tree.
    return () => { node.remove() }
  }, [node])

  return <span ref={hostRef} className={className} />
}

/**
 * Toast notification component (Obsidian 1.16 behaviour).
 * Renders at the bottom-right of the viewport and manages its own queue: one notice shows at a
 * time, in the order they arrive, with the edges of up to two more behind it. A notice's dismiss
 * timer starts when it comes to the front. Persistent notices (duration 0) let timed ones show first.
 */
export function ToastNotification() {
  const { t } = useTranslation()
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [fadingOut, setFadingOut] = useState<Set<string>>(new Set())
  const dismissTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const fadeTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  /** Remove a toast from the list (after fade-out completes). */
  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
    setFadingOut((prev) => {
      const next = new Set(prev)
      next.delete(id)
      return next
    })
    // Clean up timers
    const dismissTimer = dismissTimersRef.current.get(id)
    if (dismissTimer) {
      clearTimeout(dismissTimer)
      dismissTimersRef.current.delete(id)
    }
    const fadeTimer = fadeTimersRef.current.get(id)
    if (fadeTimer) {
      clearTimeout(fadeTimer)
      fadeTimersRef.current.delete(id)
    }
  }, [])

  /** Start the fade-out animation then remove after FADE_OUT_MS. */
  const startFadeOut = useCallback((id: string) => {
    setFadingOut((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    const fadeTimer = setTimeout(() => {
      removeToast(id)
    }, FADE_OUT_MS)
    fadeTimersRef.current.set(id, fadeTimer)
  }, [removeToast])

  /** Handle close button click — immediate fade-out. */
  const handleClose = useCallback((id: string) => {
    // Cancel the auto-dismiss timer
    const dismissTimer = dismissTimersRef.current.get(id)
    if (dismissTimer) {
      clearTimeout(dismissTimer)
      dismissTimersRef.current.delete(id)
    }
    startFadeOut(id)
  }, [startFadeOut])

  /** Add a new toast to the queue. The id is supplied by the caller (see showToast()). */
  const addToast = useCallback((incoming: Omit<ToastItem, 'createdAt'>) => {
    const newToast: ToastItem = {
      ...incoming,
      createdAt: Date.now(),
    }

    setToasts((prev) => trimToastQueue([...prev, newToast], MAX_QUEUED_TOASTS))
  }, [])

  /** Replace an already-shown toast's message in place. */
  const updateToast = useCallback((id: string, message: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, message } : t)))
  }, [])

  // Register the module-level listeners on mount
  useEffect(() => {
    addToastListener = addToast
    updateToastListener = updateToast
    dismissToastListener = handleClose
    return () => {
      addToastListener = null
      updateToastListener = null
      dismissToastListener = null
    }
  }, [addToast, updateToast, handleClose])

  // Clean up all timers on unmount
  useEffect(() => {
    return () => {
      dismissTimersRef.current.forEach((timer) => clearTimeout(timer))
      fadeTimersRef.current.forEach((timer) => clearTimeout(timer))
    }
  }, [])

  const { front, edges } = splitToastStack(toasts)
  const frontId = front?.id ?? null
  const frontDuration = front?.duration ?? 0

  // The dismiss timer starts when a notice comes to the front, not when it arrives. A duration of 0
  // means "stay until dismissed" (Obsidian's Notice semantics), so such a notice never gets a timer.
  useEffect(() => {
    if (frontId === null || frontDuration <= 0) return
    if (dismissTimersRef.current.has(frontId)) return
    const timer = setTimeout(() => {
      dismissTimersRef.current.delete(frontId)
      startFadeOut(frontId)
    }, frontDuration)
    dismissTimersRef.current.set(frontId, timer)
  }, [frontId, frontDuration, startFadeOut])

  if (front === null) {
    return null
  }

  const Icon = VARIANT_ICONS[front.variant]
  const isFading = fadingOut.has(front.id)

  return (
    <div className="toast-notification-container" role="status" aria-live="polite" aria-atomic="false">
      <div
        key={front.id}
        className={`toast-notification-item toast-notification-item--${front.variant}${isFading ? ' toast-notification-item--fading' : ''}`}
      >
        <Icon size={16} className="toast-notification-item__icon" />
        {front.messageEl
          ? <MountedNode className="toast-notification-item__message" node={front.messageEl} />
          : <span className="toast-notification-item__message">{front.message}</span>}
        <button
          type="button"
          className="toast-notification-item__close"
          onClick={() => handleClose(front.id)}
          aria-label={t('commonUi.c_close')}
        >
          <X size={14} />
        </button>
      </div>
      {edges.map((edge, index) => (
        <div
          key={edge.id}
          className={`toast-notification-edge toast-notification-edge--${edge.variant} toast-notification-edge--${index + 1}`}
          aria-hidden="true"
        />
      ))}
    </div>
  )
}
