/**
 * Follows an `obsidian://` link that the user clicked inside the running app (a note, a canvas
 * link node, an editor context menu). Such a link must never leave the page: the browser would
 * hand it to a desktop Obsidian, or to nothing.
 *
 * Like `revealFileBridge`, this is a module-level bridge: the click handlers sit deep in the
 * rendering code, the consumers (`useDeepLink`, `useProtocolAction`) in `AppContent`. A link
 * opened from the address bar takes the other road (`captureDeepLinkFromLocation` / `captureProtocolActionFromLocation`).
 *
 * @module deep-link/obsidianLinkBridge
 */

import { showToast } from '../components/ToastNotification'
import { translateNow } from '../i18n'
import type { DeepLinkTarget } from './deepLink'
import { parseObsidianUri } from './obsidianUri'
import type { ProtocolActionRequest } from './protocolAction'

const deepLinkListeners = new Set<(target: DeepLinkTarget) => void>()
const actionListeners = new Set<(request: ProtocolActionRequest) => void>()

/** Subscribes to `obsidian://open` links followed in the app; returns the unsubscribe function. */
export function onFollowedDeepLink(listener: (target: DeepLinkTarget) => void): () => void {
  deepLinkListeners.add(listener)
  return () => { deepLinkListeners.delete(listener) }
}

/** Subscribes to other `obsidian://` actions followed in the app; returns the unsubscribe function. */
export function onFollowedProtocolAction(listener: (request: ProtocolActionRequest) => void): () => void {
  actionListeners.add(listener)
  return () => { actionListeners.delete(listener) }
}

/** Whether `href` is an `obsidian://` link (case-insensitive, surrounding whitespace ignored). */
export function isObsidianUri(href: string): boolean {
  return /^obsidian:\/\//i.test(href.trim())
}

/**
 * Hands the link to the app: a deep link opens the note, any other action goes through the same
 * confirmation as a link from the address bar. An unusable link ends in a toast, never in silence.
 *
 * @returns Always `true` once `href` is an `obsidian://` link (it has been dealt with); `false`
 *   for any other string, which the caller handles itself.
 */
export function followObsidianUri(href: string): boolean {
  if (!isObsidianUri(href)) return false
  const route = parseObsidianUri(href)
  if (!route) {
    showToast('error', translateNow('deepLink.invalid'))
    return true
  }
  if ((route.kind === 'open' ? deepLinkListeners : actionListeners).size === 0) {
    // E.g. a public share, where there is no signed-in app to act in.
    showToast('error', translateNow('deepLink.notFound'))
    return true
  }
  if (route.kind === 'open') for (const l of deepLinkListeners) l(route.target)
  else for (const l of actionListeners) l(route.request)
  return true
}
