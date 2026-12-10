/**
 * CallOverlay — the video-call UI. Mounted once near the app root (gated on the
 * `chat-video` feature), so an incoming call shows up on every page, not only in Chat.
 *
 * It owns one `CallController`, feeds it the server's `call:signal` events and the
 * "call this person" requests from the chat, and renders the ringing dialog or the
 * call window. A call that ends (or fails) shows its reason as a toast.
 */
import { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { Mic, MicOff, Phone, PhoneOff, Video, VideoOff } from 'lucide-react'
import type { IApiClient } from '../api'
import { useTranslation } from '../i18n'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { onCallSignal } from '../state/callBridge'
import { showToast } from '../components/ToastNotification'
import { CallController } from './CallController'
import { createBrowserCallEnv } from './browserCallEnv'
import { onStartCallRequest } from './callBridge'
import { startRingtone } from './ringtone'
import './call.css'

export interface CallOverlayProps {
  apiClient: IApiClient
}

/** Plays a media stream; the stream is assigned as a property, React has no attribute for it. */
function StreamVideo({ stream, muted, label, className }: {
  stream: MediaStream | null
  muted: boolean
  label: string
  className: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el !== null && el.srcObject !== stream) el.srcObject = stream
  }, [stream])
  // A live call has no caption track to offer.
  // eslint-disable-next-line jsx-a11y-x/media-has-caption
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={label} />
}

/** The call dialog and window. Renders nothing while no call is going on. */
export function CallOverlay({ apiClient }: CallOverlayProps) {
  const { t } = useTranslation()
  const [controller] = useState(() => new CallController(createBrowserCallEnv(apiClient)))
  const call = useSyncExternalStore(controller.subscribe, controller.getSnapshot)

  useEffect(() => onCallSignal((signal) => { controller.handleSignal(signal) }), [controller])
  useEffect(
    () => onStartCallRequest((r) => { void controller.startCall(r.conversationId, r.peerId, r.peerName) }),
    [controller],
  )
  // Hang up for real when the overlay goes away (logout, feature switched off, tab closed).
  useEffect(() => {
    const onPageHide = (): void => { void controller.hangUp() }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      void controller.hangUp()
    }
  }, [controller])

  // A finished call tells why, once.
  useEffect(() => {
    if (call.notice === null) return
    const failed = call.notice !== 'ended' && call.notice !== 'rejected' && call.notice !== 'timeout'
    showToast(failed ? 'error' : 'info', t(`chat.call.notice.${call.notice}`))
    controller.dismissNotice()
  }, [call.notice, controller, t])

  const incoming = call.phase === 'incoming'
  // An incoming call rings until it is answered, declined or cancelled.
  useEffect(() => (incoming ? startRingtone() : undefined), [incoming])
  const trapRef = useFocusTrap<HTMLDivElement>({
    isActive: incoming,
    onEscape: () => { void controller.reject() },
  })

  if (call.phase === 'idle') return null
  const name = call.peerName ?? ''

  if (incoming) {
    return (
      <div className="call-overlay call-overlay--incoming">
        <div
          ref={trapRef}
          className="call-incoming"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="call-incoming-title"
        >
          <h2 id="call-incoming-title" className="call-incoming__title">{t('chat.call.incomingTitle')}</h2>
          <p className="call-incoming__name">{t('chat.call.incoming', { name })}</p>
          <div className="call-incoming__actions">
            <button type="button" className="call-btn call-btn--accept" onClick={() => { void controller.accept() }}>
              <Phone size={18} aria-hidden="true" />
              {t('chat.call.accept')}
            </button>
            <button type="button" className="call-btn call-btn--hangup" onClick={() => { void controller.reject() }}>
              <PhoneOff size={18} aria-hidden="true" />
              {t('chat.call.reject')}
            </button>
          </div>
        </div>
      </div>
    )
  }

  const status = call.phase === 'outgoing'
    ? t('chat.call.calling', { name })
    : call.phase === 'connecting'
      ? t('chat.call.connecting')
      : null

  return (
    <div className="call-overlay">
      <section className="call-window" role="dialog" aria-label={t('chat.call.windowLabel', { name })}>
        <div className="call-window__stage">
          <StreamVideo
            stream={call.remoteStream}
            muted={false}
            label={t('chat.call.remoteVideo', { name })}
            className="call-window__remote"
          />
          <StreamVideo
            stream={call.localStream}
            muted
            label={t('chat.call.localVideo')}
            className="call-window__local"
          />
          {status !== null && (
            <p className="call-window__status" role="status" aria-live="polite">{status}</p>
          )}
        </div>
        <div className="call-window__controls">
          <button
            type="button"
            className="call-btn"
            onClick={() => { controller.toggleMic() }}
            aria-pressed={call.micMuted}
            aria-label={call.micMuted ? t('chat.call.unmuteMic') : t('chat.call.muteMic')}
            title={call.micMuted ? t('chat.call.unmuteMic') : t('chat.call.muteMic')}
            disabled={call.localStream === null}
          >
            {call.micMuted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="call-btn"
            onClick={() => { controller.toggleCamera() }}
            aria-pressed={call.cameraOff}
            aria-label={call.cameraOff ? t('chat.call.cameraOn') : t('chat.call.cameraOff')}
            title={call.cameraOff ? t('chat.call.cameraOn') : t('chat.call.cameraOff')}
            disabled={call.localStream === null}
          >
            {call.cameraOff ? <VideoOff size={18} aria-hidden="true" /> : <Video size={18} aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="call-btn call-btn--hangup"
            onClick={() => { void controller.hangUp() }}
            aria-label={t('chat.call.hangUp')}
            title={t('chat.call.hangUp')}
          >
            <PhoneOff size={18} aria-hidden="true" />
          </button>
        </div>
      </section>
    </div>
  )
}
