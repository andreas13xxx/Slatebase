/**
 * AudioRecorderController: records the microphone into a vault attachment, like
 * Obsidian's "Audio recorder" core plugin.
 *
 *   start → MediaRecorder → stop → upload to the attachment folder → `![[Recording …]]` at the cursor
 *
 * Unlike dictation there is no transcription and no need for an open note when
 * recording starts. A recording that ends on its own (microphone unplugged, the
 * OS took it away, the page is being closed) or that the user dismisses is saved
 * anyway; losing minutes of audio is worse than a file nobody wanted.
 *
 * A module-level singleton with a subscribable state, so the status panel and the
 * `audio-recorder:start` / `audio-recorder:stop` commands share one source of truth.
 */
import type { IApiClient } from '../../api'
import { translateNow } from '../../i18n'
import { showToast } from '../../components/ToastNotification'
import { toastFailure } from '../../utils/reportFailure'
import { getActiveEditorView } from '../plugin-extensions'
import { DictationRecorder, DictationRecorderError, type IDictationRecorder } from '../dictation/dictation-recorder'
import { extensionForContentType, uploadRecordingAttachment } from '../dictation/recording-attachment'
import { claimMicrophone, releaseMicrophone } from '../dictation/recording-session'

/** State of the recorder. */
export type AudioRecorderStatus = 'idle' | 'recording' | 'saving' | 'error'

export interface AudioRecorderState {
  status: AudioRecorderStatus
  /** Human-facing message when `status === 'error'`, else null. */
  error: string | null
  /** `Date.now()` when the running recording began; null otherwise. */
  startedAt: number | null
}

/** What the controller needs to save a recording; fixed at start so a vault switch cannot misdirect it. */
export interface AudioRecorderContext {
  apiClient: IApiClient
  vaultId: string
}

/** Why a recording ended. `interrupted` and `aborted` are saved too and say so. */
type EndReason = 'user' | 'interrupted' | 'aborted'

/**
 * Builds the file name Obsidian gives a recording: `Recording YYYYMMDDHHmmss.<ext>`
 * (local time; `.m4a` for MP4 audio).
 */
export function recordingFileName(now: Date, contentType: string): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`
  return `Recording ${stamp}.${extensionForContentType(contentType)}`
}

export class AudioRecorderController {
  private state: AudioRecorderState = { status: 'idle', error: null, startedAt: null }
  private readonly recorder: IDictationRecorder
  private readonly subscribers = new Set<() => void>()
  private ctx: AudioRecorderContext | null = null
  private readonly onPageHide = (): void => { void this.finish('interrupted') }

  constructor(recorder: IDictationRecorder = new DictationRecorder()) {
    this.recorder = recorder
  }

  getState(): AudioRecorderState {
    return this.state
  }

  isRecording(): boolean {
    return this.state.status === 'recording'
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb)
    return () => { this.subscribers.delete(cb) }
  }

  private setState(next: AudioRecorderState): void {
    this.state = next
    for (const cb of this.subscribers) cb()
  }

  /** Starts a recording. Shows a toast and does nothing if one is already running. */
  async start(ctx: AudioRecorderContext): Promise<void> {
    if (this.state.status === 'recording' || this.state.status === 'saving') {
      showToast('info', translateNow('audioRecorder.alreadyRecording'))
      return
    }
    if (!claimMicrophone('audio-recorder')) {
      this.setState({ status: 'error', error: translateNow('audioRecorder.microphoneBusy'), startedAt: null })
      return
    }
    try {
      this.recorder.setInterruptionHandler?.(() => { void this.finish('interrupted') })
      await this.recorder.start()
    } catch (err) {
      releaseMicrophone('audio-recorder')
      this.setState({ status: 'error', error: messageForError(err), startedAt: null })
      return
    }
    this.ctx = ctx
    window.addEventListener('pagehide', this.onPageHide)
    this.setState({ status: 'recording', error: null, startedAt: Date.now() })
  }

  /** Ends the running recording and saves it. Shows a toast if none is running. */
  async stop(): Promise<void> {
    if (this.state.status !== 'recording') {
      showToast('info', translateNow('audioRecorder.notRecording'))
      return
    }
    await this.finish('user')
  }

  /**
   * Leaves the error state, or, while recording, ends the recording and saves it
   * (an abort never throws audio away).
   */
  reset(): void {
    if (this.state.status === 'recording') {
      void this.finish('aborted')
      return
    }
    if (this.state.status === 'error') this.setState({ status: 'idle', error: null, startedAt: null })
  }

  private async finish(reason: EndReason): Promise<void> {
    const ctx = this.ctx
    // A second trigger (interruption plus pagehide) must not save twice.
    if (this.state.status !== 'recording' || !ctx) return
    this.setState({ status: 'saving', error: null, startedAt: null })
    window.removeEventListener('pagehide', this.onPageHide)

    let blob: Blob
    let contentType: string
    try {
      const rec = await this.recorder.stop()
      blob = rec.blob
      contentType = rec.contentType
    } catch (err) {
      this.ctx = null
      releaseMicrophone('audio-recorder')
      this.setState({ status: 'error', error: messageForError(err), startedAt: null })
      return
    }
    this.ctx = null
    releaseMicrophone('audio-recorder')

    if (blob.size === 0) {
      this.setState({ status: 'error', error: translateNow('audioRecorder.empty'), startedAt: null })
      return
    }

    const name = recordingFileName(new Date(), contentType)
    try {
      const savedName = await uploadRecordingAttachment(ctx.apiClient, ctx.vaultId, blob, contentType, name)
      insertEmbed(savedName)
      const key = reason === 'user' ? 'audioRecorder.saved' : 'audioRecorder.savedInterrupted'
      showToast(reason === 'user' ? 'success' : 'warning', translateNow(key, { name: savedName }))
      this.setState({ status: 'idle', error: null, startedAt: null })
    } catch (err) {
      toastFailure('audio-recorder', err)
      downloadBlob(blob, name)
      const message = err instanceof Error && err.message ? err.message : String(err)
      this.setState({ status: 'error', error: translateNow('audioRecorder.saveFailed', { message }), startedAt: null })
    }
  }
}

/** Inserts `![[name]]` at the cursor of the open note, if there is one. The file is saved either way. */
function insertEmbed(fileName: string): void {
  const view = getActiveEditorView()
  if (!view) return
  const embed = `![[${fileName}]]`
  const { from, to } = view.state.selection.main
  view.dispatch({
    changes: { from, to, insert: embed },
    selection: { anchor: from + embed.length },
    scrollIntoView: true,
  })
  view.focus()
}

/** Hands the recording to the user as a download when it could not be uploaded. */
function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** Maps recorder errors to a concise, user-facing message. */
function messageForError(err: unknown): string {
  if (err instanceof DictationRecorderError) return err.message
  if (err instanceof Error && err.message) return err.message
  return 'Audio recording failed.'
}

// ─── Module Singleton ──────────────────────────────────────────────────────

let controller: AudioRecorderController | null = null

/** The shared audio recorder (created lazily). */
export function getAudioRecorderController(): AudioRecorderController {
  controller ??= new AudioRecorderController()
  return controller
}

/**
 * Replaces the shared controller. Test helper.
 * @internal
 */
export function _setAudioRecorderController(next: AudioRecorderController | null): void {
  controller = next
}
