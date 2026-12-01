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
export type CompanionNotification = 'noteSaved' | 'noteCreated' | 'toggleFocus' | 'feed'

type Listener = (notification: CompanionNotification) => void

const listeners = new Set<Listener>()

/** Subscribes to notifications; returns the unsubscribe function. */
export function onCompanionNotification(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Tells the companion something happened. Safe to call with no listener. */
export function notifyCompanion(notification: CompanionNotification): void {
  for (const listener of listeners) listener(notification)
}
