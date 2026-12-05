/** Lets any chat surface ask the call overlay to start a call (same pattern as the other bridges). */

/** Who to call. */
export interface StartCallRequest {
  conversationId: string
  peerId: string
  peerName: string
}

const startCallCallbacks: Set<(request: StartCallRequest) => void> = new Set()

/** The call overlay subscribes here. Returns an unsubscribe function. */
export function onStartCallRequest(cb: (request: StartCallRequest) => void): () => void {
  startCallCallbacks.add(cb)
  return () => { startCallCallbacks.delete(cb) }
}

/** Ask the call overlay to call someone. Does nothing while no overlay is mounted. */
export function requestStartCall(request: StartCallRequest): void {
  for (const cb of startCallCallbacks) cb(request)
}
