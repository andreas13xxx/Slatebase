/** The real-browser side of a video call: camera, peer connection, timers, server relay. */

import type { IApiClient } from '../api'
import type { CallEnv } from './CallController'

/** Longest wait for ICE gathering. Without STUN/TURN it finishes in well under a second. */
const GATHER_LIMIT_MS = 3_000

/** Build the `CallEnv` that talks to the real browser APIs and the server relay. */
export function createBrowserCallEnv(apiClient: IApiClient): CallEnv {
  return {
    sendSignal: (conversationId, signal) => apiClient.sendCallSignal(conversationId, signal),

    getUserMedia: () => {
      // `mediaDevices` only exists on HTTPS pages and on localhost.
      if (!navigator.mediaDevices?.getUserMedia) {
        const err = new Error('Camera access needs a secure page (HTTPS or localhost)')
        err.name = 'NotSupportedError'
        return Promise.reject(err)
      }
      return navigator.mediaDevices.getUserMedia({ audio: true, video: true })
    },

    // No ICE servers on purpose: calls work inside one network only.
    createPeer: () => new RTCPeerConnection({ iceServers: [] }),

    waitForGathering: (peer) => new Promise<void>((resolve) => {
      if (peer.iceGatheringState === 'complete') {
        resolve()
        return
      }
      const finish = (): void => {
        window.clearTimeout(timer)
        peer.removeEventListener('icegatheringstatechange', onChange)
        resolve()
      }
      const onChange = (): void => {
        if (peer.iceGatheringState === 'complete') finish()
      }
      const timer = window.setTimeout(finish, GATHER_LIMIT_MS)
      peer.addEventListener('icegatheringstatechange', onChange)
    }),

    newCallId: () => {
      const bytes = new Uint8Array(16)
      crypto.getRandomValues(bytes)
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    },

    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => { window.clearTimeout(id) },
  }
}
