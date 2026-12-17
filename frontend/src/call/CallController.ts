/**
 * One-to-one video call between two users of a conversation.
 *
 * The picture and sound go directly from browser to browser (WebRTC); the server only
 * relays the set-up messages (`invite`, `accept`, `offer`, `answer`, `reject`, `hangup`).
 * There is no STUN/TURN server -- this works inside one network. ICE candidates are
 * not trickled: both sides wait until gathering is done and send them inside the
 * session description, which keeps the number of signals small.
 *
 * Everything the controller needs from the page comes in through `CallEnv`, so tests
 * drive it with fakes (no camera, no network).
 */

import type { IncomingCallSignal } from '../state/callBridge'
import { warnFailure } from '../utils/reportFailure'

// ─── Types ───────────────────────────────────────────────────────────────────

/** Where the call is in its life. */
export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected'

/** Why a call ended or could not start; the UI turns this into text. */
export type CallNotice =
  | 'media-denied'
  | 'media-unsupported'
  | 'rejected'
  | 'busy'
  | 'timeout'
  | 'ended'
  | 'failed'
  | 'send-failed'

/** What the UI shows. A new object on every change. */
export interface CallSnapshot {
  phase: CallPhase
  conversationId: string | null
  peerId: string | null
  peerName: string | null
  micMuted: boolean
  cameraOff: boolean
  localStream: MediaStream | null
  remoteStream: MediaStream | null
  /** Set when a call ended (or failed to start); cleared by the next call. */
  notice: CallNotice | null
}

/** A signal the controller sends. */
export interface OutgoingCallSignal {
  kind: 'invite' | 'accept' | 'reject' | 'hangup' | 'offer' | 'answer'
  callId: string
  to: string
  data?: string
}

/** Everything the controller takes from the page. */
export interface CallEnv {
  /** Send a signal to the server (it relays it to `signal.to`). */
  sendSignal(conversationId: string, signal: OutgoingCallSignal): Promise<void>
  /** Ask for camera and microphone. */
  getUserMedia(): Promise<MediaStream>
  /** Create a peer connection (no ICE servers: same network only). */
  createPeer(): RTCPeerConnection
  /** Resolve once the peer has gathered its ICE candidates (or after a short limit). */
  waitForGathering(peer: RTCPeerConnection): Promise<void>
  /** A random 32-character hex ID. */
  newCallId(): string
  setTimeout(fn: () => void, ms: number): number
  clearTimeout(id: number): void
}

/** How long a call may ring before it is given up. */
export const RING_TIMEOUT_MS = 45_000

/** How long set-up may take after the call was accepted. */
export const CONNECT_TIMEOUT_MS = 30_000

const IDLE: CallSnapshot = {
  phase: 'idle',
  conversationId: null,
  peerId: null,
  peerName: null,
  micMuted: false,
  cameraOff: false,
  localStream: null,
  remoteStream: null,
  notice: null,
}

// ─── Controller ──────────────────────────────────────────────────────────────

/** Holds the state of the one call this browser can be in. */
export class CallController {
  private snapshot: CallSnapshot = IDLE
  private readonly listeners = new Set<() => void>()
  private callId: string | null = null
  private peer: RTCPeerConnection | null = null
  private timer: number | null = null
  /** Bumped on every end, so late async results of an old call are dropped. */
  private generation = 0

  private readonly env: CallEnv

  constructor(env: CallEnv) {
    this.env = env
  }

  /** Current state for the UI. */
  getSnapshot = (): CallSnapshot => this.snapshot

  /** Subscribe to state changes. Returns an unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Call the other person of a conversation. Asks for camera and microphone first,
   * so a refusal never rings the other side.
   */
  async startCall(conversationId: string, peerId: string, peerName: string): Promise<void> {
    if (this.snapshot.phase !== 'idle') return
    const gen = ++this.generation
    this.callId = this.env.newCallId()
    this.set({ ...IDLE, phase: 'outgoing', conversationId, peerId, peerName })

    const stream = await this.acquireMedia(gen)
    if (stream === null) return
    this.set({ localStream: stream })

    const callId = this.callId
    if (!(await this.send({ kind: 'invite', callId, to: peerId }, gen))) return
    this.armTimer(RING_TIMEOUT_MS, 'timeout', true)
  }

  /** Take an incoming call: asks for camera and microphone, then tells the caller. */
  async accept(): Promise<void> {
    const { phase, peerId } = this.snapshot
    if (phase !== 'incoming' || peerId === null || this.callId === null) return
    const gen = this.generation
    const callId = this.callId
    this.clearTimer()
    this.set({ phase: 'connecting' })

    const stream = await this.acquireMedia(gen, true)
    if (stream === null) return
    this.set({ localStream: stream })
    if (!(await this.send({ kind: 'accept', callId, to: peerId }, gen))) return
    this.armTimer(CONNECT_TIMEOUT_MS, 'failed', true)
  }

  /** Turn an incoming call down. */
  async reject(): Promise<void> {
    const { phase, peerId } = this.snapshot
    if (phase !== 'incoming' || peerId === null || this.callId === null) return
    await this.trySend({ kind: 'reject', callId: this.callId, to: peerId })
    this.end(null)
  }

  /** Hang up (also cancels a call that is still ringing). */
  async hangUp(): Promise<void> {
    const { phase, peerId } = this.snapshot
    if (phase === 'idle') return
    if (peerId !== null && this.callId !== null) {
      await this.trySend({ kind: 'hangup', callId: this.callId, to: peerId })
    }
    this.end(null)
  }

  /** Mute or unmute the microphone. */
  toggleMic(): void {
    const stream = this.snapshot.localStream
    if (stream === null) return
    const muted = !this.snapshot.micMuted
    for (const track of stream.getAudioTracks()) track.enabled = !muted
    this.set({ micMuted: muted })
  }

  /** Switch the camera off or on. */
  toggleCamera(): void {
    const stream = this.snapshot.localStream
    if (stream === null) return
    const off = !this.snapshot.cameraOff
    for (const track of stream.getVideoTracks()) track.enabled = !off
    this.set({ cameraOff: off })
  }

  /** Forget a notice the user has seen. */
  dismissNotice(): void {
    if (this.snapshot.notice !== null) this.set({ notice: null })
  }

  /** Handle a signal from the other side. */
  handleSignal(signal: IncomingCallSignal): void {
    if (signal.kind === 'invite') {
      this.onInvite(signal)
      return
    }
    // Everything else must belong to the running call and come from its other side.
    if (signal.callId !== this.callId || signal.from !== this.snapshot.peerId) return

    switch (signal.kind) {
      case 'accept':
        void this.onAccepted()
        break
      case 'offer':
        if (signal.data !== undefined) void this.onOffer(signal.data)
        break
      case 'answer':
        if (signal.data !== undefined) void this.onAnswer(signal.data)
        break
      case 'reject':
        this.end(this.snapshot.phase === 'outgoing' ? 'rejected' : 'ended')
        break
      case 'hangup':
        this.end('ended')
        break
    }
  }

  /** Stop everything (page is going away or the user logged out). Sends nothing. */
  dispose(): void {
    this.end(null)
    this.listeners.clear()
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private onInvite(signal: IncomingCallSignal): void {
    if (this.snapshot.phase !== 'idle') {
      // Already in a call: tell the caller without disturbing ours.
      void this.trySendFor(signal.conversationId, { kind: 'reject', callId: signal.callId, to: signal.from })
      return
    }
    this.generation++
    this.callId = signal.callId
    this.set({
      ...IDLE,
      phase: 'incoming',
      conversationId: signal.conversationId,
      peerId: signal.from,
      peerName: signal.fromName ?? signal.from,
    })
    this.armTimer(RING_TIMEOUT_MS, 'timeout', false)
  }

  /** Caller side: the other person said yes, so make the offer. */
  private async onAccepted(): Promise<void> {
    const { phase, peerId, localStream } = this.snapshot
    if (phase !== 'outgoing' || peerId === null || localStream === null || this.callId === null) return
    const gen = this.generation
    const callId = this.callId
    this.clearTimer()
    this.set({ phase: 'connecting' })
    try {
      const peer = this.openPeer(localStream)
      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      await this.env.waitForGathering(peer)
      if (gen !== this.generation) return
      const description = peer.localDescription
      if (description === null) throw new Error('no local description')
      await this.send({ kind: 'offer', callId, to: peerId, data: JSON.stringify(description) }, gen)
      this.armTimer(CONNECT_TIMEOUT_MS, 'failed', true)
    } catch {
      if (gen === this.generation) await this.failWith('failed')
    }
  }

  /** Callee side: got the offer, so answer it. */
  private async onOffer(data: string): Promise<void> {
    const { phase, peerId, localStream } = this.snapshot
    if (phase !== 'connecting' || peerId === null || localStream === null || this.callId === null || this.peer !== null) return
    const gen = this.generation
    const callId = this.callId
    try {
      const peer = this.openPeer(localStream)
      await peer.setRemoteDescription(JSON.parse(data) as RTCSessionDescriptionInit)
      const answer = await peer.createAnswer()
      await peer.setLocalDescription(answer)
      await this.env.waitForGathering(peer)
      if (gen !== this.generation) return
      const description = peer.localDescription
      if (description === null) throw new Error('no local description')
      await this.send({ kind: 'answer', callId, to: peerId, data: JSON.stringify(description) }, gen)
    } catch {
      if (gen === this.generation) await this.failWith('failed')
    }
  }

  /** Caller side: got the answer, so the connection can come up. */
  private async onAnswer(data: string): Promise<void> {
    const peer = this.peer
    if (peer === null || this.snapshot.phase !== 'connecting') return
    const gen = this.generation
    try {
      await peer.setRemoteDescription(JSON.parse(data) as RTCSessionDescriptionInit)
    } catch {
      if (gen === this.generation) await this.failWith('failed')
    }
  }

  private openPeer(localStream: MediaStream): RTCPeerConnection {
    const peer = this.env.createPeer()
    this.peer = peer
    for (const track of localStream.getTracks()) peer.addTrack(track, localStream)
    peer.ontrack = (event) => {
      const [stream] = event.streams
      if (stream !== undefined) this.set({ remoteStream: stream })
    }
    peer.onconnectionstatechange = () => {
      if (this.peer !== peer) return
      if (peer.connectionState === 'connected') {
        this.clearTimer()
        this.set({ phase: 'connected' })
      } else if (peer.connectionState === 'failed') {
        void this.failWith('failed')
      } else if (peer.connectionState === 'disconnected' || peer.connectionState === 'closed') {
        // Usually the other side closed the tab without a hangup.
        if (this.snapshot.phase === 'connected') this.end('ended')
      }
    }
    return peer
  }

  /** Camera and microphone. On failure the call ends with a notice. */
  private async acquireMedia(gen: number, tellPeer = false): Promise<MediaStream | null> {
    try {
      const stream = await this.env.getUserMedia()
      if (gen !== this.generation) {
        for (const track of stream.getTracks()) track.stop()
        return null
      }
      return stream
    } catch (err) {
      if (gen !== this.generation) return null
      const denied = err instanceof Error && (err.name === 'NotAllowedError' || err.name === 'SecurityError')
      if (tellPeer) {
        await this.failWith(denied ? 'media-denied' : 'media-unsupported')
      } else {
        this.end(denied ? 'media-denied' : 'media-unsupported')
      }
      return null
    }
  }

  /** Send a signal of the running call. A failure ends the call. */
  private async send(signal: OutgoingCallSignal, gen: number): Promise<boolean> {
    const conversationId = this.snapshot.conversationId
    if (conversationId === null) return false
    try {
      await this.env.sendSignal(conversationId, signal)
      return gen === this.generation
    } catch {
      if (gen === this.generation) this.end('send-failed')
      return false
    }
  }

  /** Best-effort send for goodbyes: a failure changes nothing. */
  private async trySend(signal: OutgoingCallSignal): Promise<void> {
    const conversationId = this.snapshot.conversationId
    if (conversationId === null) return
    await this.trySendFor(conversationId, signal)
  }

  private async trySendFor(conversationId: string, signal: OutgoingCallSignal): Promise<void> {
    try {
      await this.env.sendSignal(conversationId, signal)
    } catch (err) {
      // The other side learns from its own timeout; the console says why the signal did not arrive.
      warnFailure('call', err, 'the signal was not sent')
    }
  }

  /** End the call after a failure and tell the other side. */
  private async failWith(notice: CallNotice): Promise<void> {
    const { peerId } = this.snapshot
    const callId = this.callId
    const conversationId = this.snapshot.conversationId
    this.end(notice)
    if (peerId !== null && callId !== null && conversationId !== null) {
      await this.trySendFor(conversationId, { kind: 'hangup', callId, to: peerId })
    }
  }

  private armTimer(ms: number, notice: CallNotice, tellPeer: boolean): void {
    this.clearTimer()
    this.timer = this.env.setTimeout(() => {
      this.timer = null
      if (tellPeer) void this.failWith(notice)
      else this.end(notice)
    }, ms)
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      this.env.clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** Release camera, microphone and connection; go back to idle. */
  private end(notice: CallNotice | null): void {
    this.generation++
    this.clearTimer()
    const { localStream } = this.snapshot
    if (localStream !== null) for (const track of localStream.getTracks()) track.stop()
    if (this.peer !== null) {
      const peer = this.peer
      this.peer = null
      peer.ontrack = null
      peer.onconnectionstatechange = null
      peer.close()
    }
    this.callId = null
    this.snapshot = { ...IDLE, notice }
    this.notify()
  }

  private set(patch: Partial<CallSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch }
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}
