import { describe, it, expect, vi, beforeEach } from 'vitest'
import { AudioRecorderController, recordingFileName, type AudioRecorderContext } from './audio-recorder-controller'
import type { IDictationRecorder, DictationRecorderResult } from '../dictation/dictation-recorder'
import { DictationRecorderError } from '../dictation/dictation-recorder'
import type { IApiClient } from '../../api'
import { claimMicrophone, microphoneOwner, releaseMicrophone } from '../dictation/recording-session'
import { _reset as resetAppConfig, initialize as initializeAppConfig, setActiveVault } from '../../state/vaultAppConfigStore'

const dispatch = vi.fn()
let activeView: { state: { selection: { main: { from: number; to: number } } }; dispatch: typeof dispatch; focus: () => void } | null = null
vi.mock('../plugin-extensions', () => ({
  getActiveEditorView: () => activeView,
}))

const showToast = vi.fn()
vi.mock('../../components/ToastNotification', () => ({
  showToast: (...args: unknown[]) => showToast(...args),
}))

function makeView(from = 0, to = 0) {
  return { state: { selection: { main: { from, to } } }, dispatch, focus: vi.fn() }
}

type FakeRecorder = IDictationRecorder & {
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  interrupt: () => void
}

function makeRecorder(result: DictationRecorderResult = { blob: new Blob(['x'], { type: 'audio/webm' }), contentType: 'audio/webm' }): FakeRecorder {
  let handler: (() => void) | null = null
  return {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue(result),
    cancel: vi.fn(),
    isRecording: vi.fn().mockReturnValue(false),
    setInterruptionHandler: (h) => { handler = h },
    interrupt: () => { handler?.() },
  }
}

function makeApiClient(overrides: Partial<IApiClient> = {}): IApiClient {
  return {
    uploadFiles: vi.fn().mockResolvedValue({ uploaded: [{ fileName: 'Recording 20260101120000.webm', path: 'Recording 20260101120000.webm' }] }),
    ...overrides,
  } as unknown as IApiClient
}

function ctx(apiClient: IApiClient): AudioRecorderContext {
  return { apiClient, vaultId: 'vault-1' }
}

beforeEach(() => {
  activeView = null
  dispatch.mockReset()
  showToast.mockReset()
  releaseMicrophone('dictation')
  releaseMicrophone('audio-recorder')
  resetAppConfig()
  initializeAppConfig({ getAppConfig: vi.fn().mockResolvedValue({ attachmentFolderPath: 'Attachments' }) } as unknown as IApiClient)
  setActiveVault('vault-1')
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
})

describe('recordingFileName', () => {
  it('follows Obsidian: "Recording YYYYMMDDHHmmss.ext" in local time', () => {
    const now = new Date(2026, 0, 2, 3, 4, 5)
    expect(recordingFileName(now, 'audio/webm;codecs=opus')).toBe('Recording 20260102030405.webm')
  })

  it('uses .m4a for MP4 audio', () => {
    expect(recordingFileName(new Date(2026, 11, 20, 20, 9, 1), 'audio/mp4')).toBe('Recording 20261220200901.m4a')
  })
})

describe('AudioRecorderController', () => {
  it('starts recording without an open note', async () => {
    const recorder = makeRecorder()
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(makeApiClient()))
    expect(c.getState().status).toBe('recording')
    expect(c.getState().startedAt).not.toBeNull()
    expect(microphoneOwner()).toBe('audio-recorder')
    c.reset()
  })

  it('stop uploads the recording and embeds it at the cursor', async () => {
    activeView = makeView(4, 4)
    const api = makeApiClient()
    const c = new AudioRecorderController(makeRecorder())
    await c.start(ctx(api))
    await c.stop()

    expect(api.uploadFiles).toHaveBeenCalledOnce()
    const file = (api.uploadFiles as ReturnType<typeof vi.fn>).mock.calls[0]?.[1][0] as File
    expect(file.name).toMatch(/^Recording \d{14}\.webm$/)
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({
      changes: { from: 4, to: 4, insert: '![[Recording 20260101120000.webm]]' },
    }))
    expect(showToast).toHaveBeenCalledWith('success', expect.stringContaining('Recording 20260101120000.webm'))
    expect(c.getState().status).toBe('idle')
    expect(microphoneOwner()).toBeNull()
  })

  it('saves the file without an embed when no note is open', async () => {
    const api = makeApiClient()
    const c = new AudioRecorderController(makeRecorder())
    await c.start(ctx(api))
    await c.stop()
    expect(api.uploadFiles).toHaveBeenCalledOnce()
    expect(dispatch).not.toHaveBeenCalled()
    expect(c.getState().status).toBe('idle')
  })

  it('saves to the vault the recording started in, not the current one', async () => {
    const api = makeApiClient()
    const c = new AudioRecorderController(makeRecorder())
    await c.start({ apiClient: api, vaultId: 'vault-A' })
    await c.stop()
    expect((api.uploadFiles as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe('vault-A')
  })

  it('saves a recording that was interrupted and says so', async () => {
    const recorder = makeRecorder()
    const api = makeApiClient()
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(api))

    recorder.interrupt()
    await vi.waitFor(() => { expect(c.getState().status).toBe('idle') })

    expect(api.uploadFiles).toHaveBeenCalledOnce()
    expect(showToast).toHaveBeenCalledWith('warning', expect.stringContaining('Recording 20260101120000.webm'))
  })

  it('saves instead of discarding when the recording is dismissed', async () => {
    const api = makeApiClient()
    const recorder = makeRecorder()
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(api))

    c.reset()
    await vi.waitFor(() => { expect(c.getState().status).toBe('idle') })

    expect(recorder.cancel).not.toHaveBeenCalled()
    expect(api.uploadFiles).toHaveBeenCalledOnce()
  })

  it('saves a recording when the page is being closed', async () => {
    const api = makeApiClient()
    const c = new AudioRecorderController(makeRecorder())
    await c.start(ctx(api))

    window.dispatchEvent(new Event('pagehide'))
    await vi.waitFor(() => { expect(api.uploadFiles).toHaveBeenCalledOnce() })
  })

  it('saves only once when an interruption and a stop arrive together', async () => {
    const recorder = makeRecorder()
    const api = makeApiClient()
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(api))

    recorder.interrupt()
    await c.stop()
    await vi.waitFor(() => { expect(c.getState().status).toBe('idle') })
    expect(api.uploadFiles).toHaveBeenCalledOnce()
  })

  it('refuses an empty recording with a visible error', async () => {
    const api = makeApiClient()
    const c = new AudioRecorderController(makeRecorder({ blob: new Blob([], { type: 'audio/webm' }), contentType: 'audio/webm' }))
    await c.start(ctx(api))
    await c.stop()
    expect(api.uploadFiles).not.toHaveBeenCalled()
    expect(c.getState().status).toBe('error')
    expect(c.getState().error).toBeTruthy()
  })

  it('downloads the recording and reports an error when the upload fails', async () => {
    const api = makeApiClient({ uploadFiles: vi.fn().mockRejectedValue(new Error('disk full')) })
    const errorSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const c = new AudioRecorderController(makeRecorder())
    await c.start(ctx(api))
    await c.stop()

    expect(click).toHaveBeenCalledOnce()
    expect(c.getState().status).toBe('error')
    expect(c.getState().error).toContain('disk full')
    expect(showToast).toHaveBeenCalledWith('error', expect.any(String))
    expect(microphoneOwner()).toBeNull()
    errorSpy.mockRestore()
    click.mockRestore()
  })

  it('shows the reason when the microphone cannot be opened', async () => {
    const recorder = makeRecorder()
    recorder.start.mockRejectedValue(new DictationRecorderError('permission-denied', 'Microphone access was denied.'))
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(makeApiClient()))
    expect(c.getState()).toMatchObject({ status: 'error', error: 'Microphone access was denied.' })
    expect(microphoneOwner()).toBeNull()
  })

  it('refuses to start while dictation holds the microphone', async () => {
    claimMicrophone('dictation')
    const recorder = makeRecorder()
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(makeApiClient()))
    expect(recorder.start).not.toHaveBeenCalled()
    expect(c.getState().status).toBe('error')
  })

  it('tells the user when start is called twice or stop without a recording', async () => {
    const c = new AudioRecorderController(makeRecorder())
    await c.stop()
    expect(showToast).toHaveBeenCalledWith('info', expect.any(String))

    showToast.mockClear()
    await c.start(ctx(makeApiClient()))
    await c.start(ctx(makeApiClient()))
    expect(showToast).toHaveBeenCalledWith('info', expect.any(String))
    c.reset()
  })

  it('reset clears an error', async () => {
    const recorder = makeRecorder()
    recorder.start.mockRejectedValue(new Error('boom'))
    const c = new AudioRecorderController(recorder)
    await c.start(ctx(makeApiClient()))
    expect(c.getState().status).toBe('error')
    c.reset()
    expect(c.getState().status).toBe('idle')
  })

  it('notifies subscribers on every state change', async () => {
    const c = new AudioRecorderController(makeRecorder())
    const cb = vi.fn()
    const off = c.subscribe(cb)
    await c.start(ctx(makeApiClient()))
    await c.stop()
    expect(cb.mock.calls.length).toBeGreaterThanOrEqual(3)
    off()
  })
})
