/**
 * DictationRecorder — records microphone audio via the browser's MediaRecorder.
 *
 * Deliberately not part of the Obsidian plugin-compat layer: `navigator.
 * mediaDevices` is a plain Web API, available without any shim (it just needs a
 * secure context — HTTPS or localhost). The recorded Blob is handed to the
 * dictation controller, which uploads it to the backend for transcription.
 *
 * Degrades with a clear error rather than a silent failure when the microphone
 * is unavailable (no `mediaDevices`, permission denied, insecure context).
 */

/** Error thrown when recording cannot start; carries a stable, user-facing reason. */
export class DictationRecorderError extends Error {
  readonly reason: 'unsupported' | 'permission-denied' | 'insecure-context' | 'failed'

  constructor(reason: DictationRecorderError['reason'], message: string) {
    super(message)
    this.name = 'DictationRecorderError'
    this.reason = reason
  }
}

/** The finished recording: a Blob plus its MIME type. */
export interface DictationRecorderResult {
  blob: Blob
  contentType: string
}

export interface IDictationRecorder {
  start(): Promise<void>
  stop(): Promise<DictationRecorderResult>
  cancel(): void
  isRecording(): boolean
  /**
   * Registers a callback for a recording that ended without `stop()` being called
   * (microphone unplugged, the OS took the microphone away, the browser stopped
   * the recorder). The audio captured so far is still returned by `stop()`.
   */
  setInterruptionHandler?(handler: (() => void) | null): void
}

/**
 * Candidate MIME types in preference order. WebM/Opus first (compact, widely
 * supported, decodes fine both in an <audio> embed and by Whisper); Ogg as a
 * fallback (Firefox historically preferred it), then MP4/AAC, the only format
 * Safari and iOS can record, then let the browser pick.
 */
const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4',
]

/** Length of one recorded slice. Short slices keep the captured audio retrievable after an interruption. */
const TIMESLICE_MS = 1000

/** Picks the first MediaRecorder-supported MIME type, or '' to let the browser decide. */
export function pickSupportedMimeType(): string {
  const MR = (globalThis as { MediaRecorder?: typeof MediaRecorder }).MediaRecorder
  if (MR && typeof MR.isTypeSupported === 'function') {
    for (const type of PREFERRED_MIME_TYPES) {
      if (MR.isTypeSupported(type)) return type
    }
  }
  return ''
}

export class DictationRecorder implements IDictationRecorder {
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private chunks: Blob[] = []
  private mimeType = ''
  /** Resolves with the recording once the MediaRecorder has fired its `stop` event. */
  private finished: Promise<DictationRecorderResult> | null = null
  /** True while `stop()`/`cancel()` runs, so their `stop` event is not mistaken for an interruption. */
  private ending = false
  private interruptionHandler: (() => void) | null = null

  setInterruptionHandler(handler: (() => void) | null): void {
    this.interruptionHandler = handler
  }

  isRecording(): boolean {
    return this.recorder !== null && this.recorder.state === 'recording'
  }

  async start(): Promise<void> {
    if (this.isRecording()) return

    const mediaDevices = (globalThis.navigator as Navigator | undefined)?.mediaDevices
    if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
      // Most commonly: page served over plain HTTP (getUserMedia is gated on a
      // secure context), or a browser without the API.
      const insecure = typeof globalThis.isSecureContext === 'boolean' && !globalThis.isSecureContext
      throw new DictationRecorderError(
        insecure ? 'insecure-context' : 'unsupported',
        insecure
          ? 'Microphone access requires a secure (HTTPS) connection.'
          : 'Microphone recording is not supported in this browser.',
      )
    }

    let stream: MediaStream
    try {
      stream = await mediaDevices.getUserMedia({ audio: true })
    } catch (err) {
      // A user-denied permission surfaces as NotAllowedError / SecurityError.
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
        throw new DictationRecorderError('permission-denied', 'Microphone access was denied.')
      }
      throw new DictationRecorderError('failed', 'Could not access the microphone.')
    }

    this.stream = stream
    this.chunks = []
    this.ending = false
    this.mimeType = pickSupportedMimeType()

    try {
      this.recorder = this.mimeType
        ? new MediaRecorder(stream, { mimeType: this.mimeType })
        : new MediaRecorder(stream)
    } catch {
      this.releaseStream()
      throw new DictationRecorderError('failed', 'Could not start the audio recorder.')
    }

    const recorder = this.recorder
    recorder.addEventListener('dataavailable', (event: BlobEvent) => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data)
    })
    this.finished = new Promise<DictationRecorderResult>((resolve) => {
      recorder.addEventListener('stop', () => {
        const contentType = this.mimeType || recorder.mimeType || 'audio/webm'
        resolve({ blob: new Blob(this.chunks, { type: contentType }), contentType })
        if (!this.ending) this.interruptionHandler?.()
      })
    })
    // The OS or the user can take the microphone away mid-recording (unplugged
    // headset, iOS call). Stop the recorder so the captured audio is flushed.
    for (const track of stream.getTracks()) {
      if (typeof track.addEventListener !== 'function') continue
      track.addEventListener('ended', () => {
        if (!this.ending && recorder.state !== 'inactive') recorder.stop()
      })
    }
    recorder.start(TIMESLICE_MS)
  }

  async stop(): Promise<DictationRecorderResult> {
    const recorder = this.recorder
    const finished = this.finished
    if (!recorder || !finished) {
      throw new DictationRecorderError('failed', 'No active recording to stop.')
    }

    this.ending = true
    // After an interruption the recorder is already inactive; its result is waiting.
    if (recorder.state !== 'inactive') recorder.stop()
    const result = await finished

    this.releaseStream()
    this.recorder = null
    this.finished = null
    this.chunks = []
    return result
  }

  cancel(): void {
    this.ending = true
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop()
      } catch {
        // Ignore — we're tearing down anyway.
      }
    }
    this.releaseStream()
    this.recorder = null
    this.finished = null
    this.chunks = []
  }

  private releaseStream(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop()
      this.stream = null
    }
  }
}
