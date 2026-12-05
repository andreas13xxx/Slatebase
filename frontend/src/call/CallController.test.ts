import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  CallController,
  RING_TIMEOUT_MS,
  type CallEnv,
  type OutgoingCallSignal,
} from './CallController'
import type { IncomingCallSignal } from '../state/callBridge'

const CALL_ID = 'c'.repeat(32)

interface FakeTrack { enabled: boolean; stop: ReturnType<typeof vi.fn> }

function fakeStream(): MediaStream {
  const audio: FakeTrack = { enabled: true, stop: vi.fn() }
  const video: FakeTrack = { enabled: true, stop: vi.fn() }
  return {
    getTracks: () => [audio, video],
    getAudioTracks: () => [audio],
    getVideoTracks: () => [video],
  } as unknown as MediaStream
}

interface FakePeer {
  ontrack: unknown
  onconnectionstatechange: (() => void) | null
  connectionState: string
  localDescription: { type: string; sdp: string } | null
  addTrack: ReturnType<typeof vi.fn>
  createOffer: ReturnType<typeof vi.fn>
  createAnswer: ReturnType<typeof vi.fn>
  setLocalDescription: ReturnType<typeof vi.fn>
  setRemoteDescription: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

function fakePeer(kind: 'offer' | 'answer'): FakePeer {
  const peer: FakePeer = {
    ontrack: null,
    onconnectionstatechange: null,
    connectionState: 'new',
    localDescription: null,
    addTrack: vi.fn(),
    createOffer: vi.fn(async () => ({ type: 'offer', sdp: 'offer-sdp' })),
    createAnswer: vi.fn(async () => ({ type: 'answer', sdp: 'answer-sdp' })),
    setLocalDescription: vi.fn(async (d: { type: string; sdp: string }) => { peer.localDescription = d }),
    setRemoteDescription: vi.fn(async () => {}),
    close: vi.fn(),
  }
  void kind
  return peer
}

interface Harness {
  controller: CallController
  sent: OutgoingCallSignal[]
  peers: FakePeer[]
  getUserMedia: ReturnType<typeof vi.fn>
  timers: Array<{ fn: () => void; ms: number; id: number }>
}

function setup(): Harness {
  const sent: OutgoingCallSignal[] = []
  const peers: FakePeer[] = []
  const timers: Harness['timers'] = []
  let nextTimer = 1
  const getUserMedia = vi.fn(async () => fakeStream())
  const env: CallEnv = {
    sendSignal: async (_conversationId, signal) => { sent.push(signal) },
    getUserMedia,
    createPeer: () => {
      const peer = fakePeer('offer')
      peers.push(peer)
      return peer as unknown as RTCPeerConnection
    },
    waitForGathering: async () => {},
    newCallId: () => CALL_ID,
    setTimeout: (fn, ms) => {
      const id = nextTimer++
      timers.push({ fn, ms, id })
      return id
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((t) => t.id === id)
      if (i >= 0) timers.splice(i, 1)
    },
  }
  return { controller: new CallController(env), sent, peers, getUserMedia, timers }
}

function incoming(partial: Partial<IncomingCallSignal>): IncomingCallSignal {
  return { conversationId: 'conv', callId: CALL_ID, kind: 'invite', from: 'bob', fromName: 'Bob', ...partial }
}

/** Let pending promise work finish. */
const flush = async (): Promise<void> => { await new Promise((r) => setTimeout(r, 0)) }

describe('CallController', () => {
  let h: Harness
  beforeEach(() => { h = setup() })

  describe('calling out', () => {
    it('asks for the camera first, then invites and waits', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      expect(h.getUserMedia).toHaveBeenCalledTimes(1)
      expect(h.sent).toEqual([{ kind: 'invite', callId: CALL_ID, to: 'bob' }])
      expect(h.controller.getSnapshot().phase).toBe('outgoing')
      expect(h.timers.some((t) => t.ms === RING_TIMEOUT_MS)).toBe(true)
    })

    it('does not ring the other side when the camera is refused', async () => {
      h.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
      await h.controller.startCall('conv', 'bob', 'Bob')
      expect(h.sent).toEqual([])
      const snap = h.controller.getSnapshot()
      expect(snap.phase).toBe('idle')
      expect(snap.notice).toBe('media-denied')
    })

    it('reports a missing camera API as unsupported', async () => {
      h.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotSupportedError' }))
      await h.controller.startCall('conv', 'bob', 'Bob')
      expect(h.controller.getSnapshot().notice).toBe('media-unsupported')
    })

    it('makes the offer once accepted, and connects after the answer', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      h.controller.handleSignal(incoming({ kind: 'accept' }))
      await flush()

      expect(h.peers).toHaveLength(1)
      const offer = h.sent.find((s) => s.kind === 'offer')
      expect(offer?.to).toBe('bob')
      expect(JSON.parse(offer?.data ?? '{}')).toMatchObject({ type: 'offer' })
      expect(h.controller.getSnapshot().phase).toBe('connecting')

      h.controller.handleSignal(incoming({ kind: 'answer', data: JSON.stringify({ type: 'answer', sdp: 'x' }) }))
      await flush()
      expect(h.peers[0]?.setRemoteDescription).toHaveBeenCalledTimes(1)

      const peer = h.peers[0]
      if (peer === undefined) throw new Error('no peer')
      peer.connectionState = 'connected'
      peer.onconnectionstatechange?.()
      expect(h.controller.getSnapshot().phase).toBe('connected')
    })

    it('gives up and tells the person when nobody answers', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      h.timers.find((t) => t.ms === RING_TIMEOUT_MS)?.fn()
      await flush()
      expect(h.controller.getSnapshot().notice).toBe('timeout')
      expect(h.sent.at(-1)).toEqual({ kind: 'hangup', callId: CALL_ID, to: 'bob' })
    })

    it('shows "rejected" when the other side declines', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      h.controller.handleSignal(incoming({ kind: 'reject' }))
      expect(h.controller.getSnapshot().phase).toBe('idle')
      expect(h.controller.getSnapshot().notice).toBe('rejected')
    })
  })

  describe('being called', () => {
    it('shows the caller and waits for a decision', () => {
      h.controller.handleSignal(incoming({}))
      const snap = h.controller.getSnapshot()
      expect(snap.phase).toBe('incoming')
      expect(snap.peerName).toBe('Bob')
      expect(h.getUserMedia).not.toHaveBeenCalled()
    })

    it('declines with a signal', async () => {
      h.controller.handleSignal(incoming({}))
      await h.controller.reject()
      expect(h.sent).toEqual([{ kind: 'reject', callId: CALL_ID, to: 'bob' }])
      expect(h.controller.getSnapshot().phase).toBe('idle')
    })

    it('accepts, then answers the offer', async () => {
      h.controller.handleSignal(incoming({}))
      await h.controller.accept()
      expect(h.sent).toEqual([{ kind: 'accept', callId: CALL_ID, to: 'bob' }])

      h.controller.handleSignal(incoming({ kind: 'offer', data: JSON.stringify({ type: 'offer', sdp: 'x' }) }))
      await flush()
      const answer = h.sent.find((s) => s.kind === 'answer')
      expect(JSON.parse(answer?.data ?? '{}')).toMatchObject({ type: 'answer' })
    })

    it('hangs up on the caller when the camera is refused after accepting', async () => {
      h.controller.handleSignal(incoming({}))
      h.getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
      await h.controller.accept()
      expect(h.sent).toEqual([{ kind: 'hangup', callId: CALL_ID, to: 'bob' }])
      expect(h.controller.getSnapshot().notice).toBe('media-denied')
    })

    it('turns a second call away while one is going on, without disturbing it', async () => {
      h.controller.handleSignal(incoming({}))
      h.controller.handleSignal(incoming({ callId: 'd'.repeat(32), from: 'carol', fromName: 'Carol' }))
      await flush()
      expect(h.sent).toEqual([{ kind: 'reject', callId: 'd'.repeat(32), to: 'carol' }])
      expect(h.controller.getSnapshot().peerId).toBe('bob')
    })
  })

  describe('safety', () => {
    it('ignores signals of another call or from someone else', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      h.controller.handleSignal(incoming({ kind: 'hangup', callId: 'e'.repeat(32) }))
      h.controller.handleSignal(incoming({ kind: 'hangup', from: 'mallory' }))
      expect(h.controller.getSnapshot().phase).toBe('outgoing')
    })

    it('ignores an offer when no call was accepted', async () => {
      h.controller.handleSignal(incoming({}))
      h.controller.handleSignal(incoming({ kind: 'offer', data: '{}' }))
      await flush()
      expect(h.peers).toHaveLength(0)
    })

    it('hangs up and lets the camera go', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      const stream = h.controller.getSnapshot().localStream
      await h.controller.hangUp()
      expect(h.sent.at(-1)).toEqual({ kind: 'hangup', callId: CALL_ID, to: 'bob' })
      for (const track of stream?.getTracks() ?? []) {
        expect((track as unknown as FakeTrack).stop).toHaveBeenCalled()
      }
      expect(h.controller.getSnapshot().phase).toBe('idle')
    })

    it('ends when the other side hangs up', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      h.controller.handleSignal(incoming({ kind: 'accept' }))
      await flush()
      h.controller.handleSignal(incoming({ kind: 'hangup' }))
      expect(h.controller.getSnapshot().phase).toBe('idle')
      expect(h.peers[0]?.close).toHaveBeenCalled()
    })
  })

  describe('controls', () => {
    it('mutes the microphone and turns the camera off', async () => {
      await h.controller.startCall('conv', 'bob', 'Bob')
      const stream = h.controller.getSnapshot().localStream
      h.controller.toggleMic()
      h.controller.toggleCamera()
      expect(stream?.getAudioTracks()[0]?.enabled).toBe(false)
      expect(stream?.getVideoTracks()[0]?.enabled).toBe(false)
      expect(h.controller.getSnapshot()).toMatchObject({ micMuted: true, cameraOff: true })
      h.controller.toggleMic()
      expect(stream?.getAudioTracks()[0]?.enabled).toBe(true)
    })
  })
})
