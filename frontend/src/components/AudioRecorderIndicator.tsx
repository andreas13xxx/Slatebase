/**
 * AudioRecorderIndicator: floating status panel of the audio recorder
 * (`audio-recorder:start` / `audio-recorder:stop`). Renders nothing while idle;
 * shows the running time and a stop button while recording, a saving hint, and an
 * error alert that can be dismissed.
 *
 * State comes from the shared `AudioRecorderController` (via `useSyncExternalStore`),
 * so the panel and the commands never disagree. Layout reuses the dictation panel's
 * classes: both are the same kind of floating recording panel.
 */
import { useEffect, useState, useSyncExternalStore, useCallback } from 'react'
import { useTranslation } from '../i18n'
import { Mic, Square, Loader2, AlertCircle, X } from 'lucide-react'
import { getAudioRecorderController } from '../editor/audio-recorder/audio-recorder-controller'
import { formatRecordingTime } from '../editor/audio-recorder/format-recording-time'
import './DictationIndicator.css'

export function AudioRecorderIndicator() {
  const { t } = useTranslation()
  const controller = getAudioRecorderController()
  const state = useSyncExternalStore(
    (cb) => controller.subscribe(cb),
    () => controller.getState(),
  )
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (state.status !== 'recording') return
    const timer = window.setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { window.clearInterval(timer) }
  }, [state.status])

  const stop = useCallback(() => { void controller.stop() }, [controller])
  const dismiss = useCallback(() => { controller.reset() }, [controller])

  if (state.status === 'idle') return null

  // `now` is refreshed once a second; right after the start it can still be older than `startedAt`.
  const elapsed = state.startedAt === null ? 0 : now - state.startedAt

  return (
    <div className="dictation-indicator" data-status={state.status}>
      {state.status === 'recording' && (
        <div className="dictation-indicator__panel">
          <span className="dictation-indicator__pulse" aria-hidden="true">
            <Mic size={16} />
          </span>
          {/* Only this static label is a live region: the ticking timer must not be read out every second. */}
          <span className="dictation-indicator__label" role="status">{t('audioRecorder.recording')}</span>
          <span className="dictation-indicator__label" role="timer" aria-label={t('audioRecorder.duration')}>
            {formatRecordingTime(elapsed)}
          </span>
          <button type="button" className="dictation-indicator__stop" onClick={stop}>
            <Square size={14} aria-hidden="true" />
            <span>{t('audioRecorder.stop')}</span>
          </button>
        </div>
      )}

      {state.status === 'saving' && (
        <div className="dictation-indicator__panel" role="status" aria-live="polite">
          <Loader2 size={16} className="dictation-indicator__spinner" aria-hidden="true" />
          <span className="dictation-indicator__label">{t('audioRecorder.saving')}</span>
        </div>
      )}

      {state.status === 'error' && (
        <div className="dictation-indicator__panel dictation-indicator__panel--error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span className="dictation-indicator__label">{state.error}</span>
          <button
            type="button"
            className="dictation-indicator__dismiss"
            onClick={dismiss}
            aria-label={t('commonUi.c_closeHint')}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
}
