/**
 * Module-level bridge between RealtimeProvider (SSE `call:signal` events) and the
 * call controller. RealtimeProvider sits above the app content, so it cannot reach
 * the controller directly -- same pattern as `realtimeChatBridge.ts`.
 */

/** A call signal as delivered by the server. */
export interface IncomingCallSignal {
  conversationId: string
  callId: string
  kind: 'invite' | 'accept' | 'reject' | 'hangup' | 'offer' | 'answer'
  /** User ID of the sender. */
  from: string
  fromName?: string
  /** Session description as a JSON string (offer/answer only). */
  data?: string
}

/** Callback for incoming call signals. */
export type CallSignalCallback = (signal: IncomingCallSignal) => void

const callSignalCallbacks: Set<CallSignalCallback> = new Set()

/** Subscribe to incoming call signals. Returns an unsubscribe function. */
export function onCallSignal(cb: CallSignalCallback): () => void {
  callSignalCallbacks.add(cb)
  return () => { callSignalCallbacks.delete(cb) }
}

/** Deliver an incoming call signal to all subscribers (called by RealtimeProvider). */
export function dispatchCallSignal(signal: IncomingCallSignal): void {
  for (const cb of callSignalCallbacks) {
    cb(signal)
  }
}
