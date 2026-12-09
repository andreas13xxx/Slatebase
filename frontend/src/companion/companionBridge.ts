/**
 * Module-level bridge for events the companion reacts to.
 *
 * Same pattern as `state/fileOpBridge.ts` and `state/realtimeVaultBridge.ts`:
 * the code that saves a note must not import the companion, so it just calls
 * `notifyCompanion` and whoever is listening (the overlay) picks it up.
 * Without a listener the call does nothing.
 *
 * `vault:change` events exclude the user who made the change, so a note saved
 * in this window reaches the companion only through this bridge.
 *
 * @module companion/companionBridge
 */

/** Things the rest of the app can tell the companion about. */
export type CompanionNotification = 'noteSaved' | 'noteCreated' | 'toggleFocus' | 'feed' | 'pet' | 'menu'

type Listener = (notification: CompanionNotification) => void

const listeners = new Set<Listener>()

/** Longest text a plugin may make the companion say. */
export const SAY_MAX_LENGTH = 200

type SayListener = (text: string) => void
const sayListeners = new Set<SayListener>()

/** Subscribes to "say this" requests; returns the unsubscribe function. */
export function onCompanionSay(listener: SayListener): () => void {
  sayListeners.add(listener)
  return () => { sayListeners.delete(listener) }
}

/**
 * Small API for plugins and other code: the companion says `text` in a speech
 * bubble. Control characters are dropped, the text is cut to {@link SAY_MAX_LENGTH}.
 * Does nothing when no companion is listening or the text is empty.
 */
export function companionSay(text: unknown): void {
  if (typeof text !== 'string') return
  const clean = Array.from(text).filter((ch) => {
    const code = ch.codePointAt(0) ?? 0
    return code > 0x1f && (code < 0x7f || code > 0x9f)
  }).join('').trim().slice(0, SAY_MAX_LENGTH)
  if (clean === '') return
  for (const listener of sayListeners) listener(clean)
}

/** Subscribes to notifications; returns the unsubscribe function. */
export function onCompanionNotification(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Tells the companion something happened. Safe to call with no listener. */
export function notifyCompanion(notification: CompanionNotification): void {
  for (const listener of listeners) listener(notification)
}
