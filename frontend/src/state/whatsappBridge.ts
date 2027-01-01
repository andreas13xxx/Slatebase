/**
 * Module-level bridge between RealtimeProvider (SSE `whatsapp:update` events) and the WhatsApp view
 * and settings. RealtimeProvider sits above them in the tree, so it cannot call into them directly;
 * they subscribe here instead.
 *
 * Pattern: same as realtimeVaultBridge.
 */

/** What changed: a message arrived in a chat, or the state of the link changed. */
export interface WhatsAppUpdateEvent {
  /** `avatar`: the profile picture of `chatId` changed. */
  kind: 'message' | 'status' | 'avatar'
  chatId?: string
}

export type WhatsAppUpdateCallback = (event: WhatsAppUpdateEvent) => void

const callbacks: Set<WhatsAppUpdateCallback> = new Set()

/** Subscribes to incoming `whatsapp:update` events. Returns an unsubscribe function. */
export function onWhatsAppUpdate(cb: WhatsAppUpdateCallback): () => void {
  callbacks.add(cb)
  return () => { callbacks.delete(cb) }
}

/** Passes an incoming `whatsapp:update` event to every subscriber. */
export function dispatchWhatsAppUpdate(event: WhatsAppUpdateEvent): void {
  for (const cb of callbacks) cb(event)
}
