import { describe, test, expect, beforeEach, vi } from 'vitest'
import { render, screen, act, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AudioRecorderIndicator } from './AudioRecorderIndicator'
import { formatRecordingTime } from '../editor/audio-recorder/format-recording-time'
import {
  AudioRecorderController,
  _setAudioRecorderController,
} from '../editor/audio-recorder/audio-recorder-controller'
import type { IDictationRecorder } from '../editor/dictation/dictation-recorder'
import { DictationRecorderError } from '../editor/dictation/dictation-recorder'
import { releaseMicrophone } from '../editor/dictation/recording-session'
import type { IApiClient } from '../api'

vi.mock('../editor/plugin-extensions', () => ({ getActiveEditorView: () => null }))
vi.mock('./ToastNotification', () => ({ showToast: vi.fn() }))

function makeRecorder(over: Partial<IDictationRecorder> = {}): IDictationRecorder {
  return {
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn().mockResolvedValue({ blob: new Blob(['x']), contentType: 'audio/webm' }),
    cancel: vi.fn(),
    isRecording: vi.fn().mockReturnValue(false),
    ...over,
  }
}

const apiClient = {
  uploadFiles: vi.fn().mockResolvedValue({ uploaded: [{ fileName: 'Recording 1.webm', path: 'Recording 1.webm' }] }),
} as unknown as IApiClient
const ctx = { apiClient, vaultId: 'vault-1' }

describe('formatRecordingTime', () => {
  test('formats minutes and seconds', () => {
    expect(formatRecordingTime(0)).toBe('0:00')
    expect(formatRecordingTime(65_000)).toBe('1:05')
  })

  test('adds hours from one hour on and never goes negative', () => {
    expect(formatRecordingTime(3_725_000)).toBe('1:02:05')
    expect(formatRecordingTime(-5)).toBe('0:00')
  })
})

describe('AudioRecorderIndicator', () => {
  beforeEach(() => {
    releaseMicrophone('audio-recorder')
  })

  test('renders nothing while idle', async () => {
    _setAudioRecorderController(new AudioRecorderController(makeRecorder()))
    const { container } = render(<AudioRecorderIndicator />)
    expect(container.firstChild).toBeNull()
    expect(await axe(container)).toHaveNoViolations()
  })

  test('shows the timer and a working stop button while recording, without axe violations', async () => {
    const controller = new AudioRecorderController(makeRecorder())
    _setAudioRecorderController(controller)
    const { container } = render(<AudioRecorderIndicator />)

    await act(async () => { await controller.start(ctx) })
    expect(screen.getByRole('timer')).toHaveTextContent('0:00')
    expect(await axe(container)).toHaveNoViolations()

    await act(async () => { fireEvent.click(screen.getByRole('button')) })
    expect(apiClient.uploadFiles).toHaveBeenCalled()
    expect(container.firstChild).toBeNull()
  })

  test('shows a dismissible error alert without axe violations', async () => {
    const controller = new AudioRecorderController(makeRecorder({
      start: vi.fn().mockRejectedValue(new DictationRecorderError('permission-denied', 'Microphone access was denied.')),
    }))
    _setAudioRecorderController(controller)
    const { container } = render(<AudioRecorderIndicator />)

    await act(async () => { await controller.start(ctx) })
    expect(screen.getByRole('alert')).toHaveTextContent('Microphone access was denied.')
    expect(await axe(container)).toHaveNoViolations()

    await act(async () => { fireEvent.click(screen.getByRole('button')) })
    expect(container.firstChild).toBeNull()
  })
})
