import type { ConnectionStatus } from '../state/realtimeState'

let everConnected = false
let connected = false

/**
 * Remembers the state of the realtime connection. A connection that was up once and is now down
 * means the server is restarting (or the network is gone), so failed requests are expected then.
 */
export function noteRealtimeStatus(status: ConnectionStatus): void {
  if (status === 'connected') {
    everConnected = true
    connected = true
  } else {
    connected = false
  }
}

/** True while the realtime connection is down after having been up. */
export function isServerRestarting(): boolean {
  return everConnected && !connected
}

/** Resets the state (tests). */
export function resetServerState(): void {
  everConnected = false
  connected = false
}
