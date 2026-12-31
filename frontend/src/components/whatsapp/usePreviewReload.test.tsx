import { describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { AppProvider } from '../../state'
import type { IApiClient, WhatsAppPreviewReloadInfo } from '../../api'
import { previewReloadText, usePreviewReload } from './usePreviewReload'

const CHAT = 'c@s.whatsapp.net'
const run = (extra: Partial<WhatsAppPreviewReloadInfo>): WhatsAppPreviewReloadInfo => ({ state: 'done', missing: 4, filled: 2, reason: null, ...extra })

function setup(api: Record<string, unknown>, onProgress = vi.fn()) {
  const wrapper = ({ children }: { children: ReactNode }) => <AppProvider apiClient={{ getWhatsAppPreviewReload: async () => run({ state: 'idle', missing: 0, filled: 0 }), ...api } as unknown as IApiClient}>{children}</AppProvider>
  return { onProgress, ...renderHook(() => usePreviewReload(CHAT, onProgress), { wrapper }) }
}

describe('previewReloadText', () => {
  it('names a concrete reason for every ending', () => {
    expect(previewReloadText(run({ state: 'running', reason: null }))).toContain('2')
    expect(previewReloadText(run({ reason: 'none_missing' }))).not.toBe('')
    expect(previewReloadText(run({ reason: 'no_more_history' }))).toMatch(/WhatsApp/)
    expect(previewReloadText(run({ reason: 'phone_silent' }))).toMatch(/Telefon|phone/)
    expect(previewReloadText(run({ reason: 'request_failed', detail: 'Not authenticated' }))).toContain('Not authenticated')
    expect(previewReloadText(run({ reason: 'not_connected' }))).not.toBe('')
    expect(previewReloadText(run({ reason: 'busy' }))).toMatch(/anderen Chat|another chat/)
    expect(previewReloadText(run({ reason: 'cooldown', detail: '7' }))).toContain('7')
  })
})

describe('usePreviewReload', () => {
  it('starts a run, and reports progress when it ends', async () => {
    const reloadWhatsAppPreviews = vi.fn(async () => run({ state: 'done', filled: 0, reason: 'none_missing', missing: 0 }))
    const { result, onProgress } = setup({ reloadWhatsAppPreviews })
    act(() => result.current.start())
    await waitFor(() => expect(result.current.run?.reason).toBe('none_missing'))
    expect(reloadWhatsAppPreviews).toHaveBeenCalledWith(CHAT)
    expect(onProgress).toHaveBeenCalledWith(CHAT)
  })

  it('shows the reason of a refused start instead of a bare "failed"', async () => {
    const reloadWhatsAppPreviews = vi.fn(async () => { throw new Error('WhatsApp ist nicht verbunden. Verbinde das Telefon in den Einstellungen.') })
    const { result } = setup({ reloadWhatsAppPreviews })
    act(() => result.current.start())
    await waitFor(() => expect(result.current.error).toContain('nicht verbunden'))
  })

  it('follows a running run until it is done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const reloadWhatsAppPreviews = vi.fn(async () => run({ state: 'running', filled: 0 }))
      const getWhatsAppPreviewReload = vi.fn(async () => run({ state: 'done', filled: 3, reason: 'all_filled' }))
      const { result, onProgress } = setup({ reloadWhatsAppPreviews, getWhatsAppPreviewReload })
      act(() => result.current.start())
      await waitFor(() => expect(result.current.run?.state).toBe('running'))
      await act(async () => { await vi.advanceTimersByTimeAsync(3_100) })
      await waitFor(() => expect(result.current.run).toMatchObject({ state: 'done', reason: 'all_filled' }))
      expect(onProgress).toHaveBeenCalledWith(CHAT)
    } finally {
      vi.useRealTimers()
    }
  })

  it('S5: picks up a run that goes on in the backend when the chat opens', async () => {
    const getWhatsAppPreviewReload = vi.fn(async () => run({ state: 'running', filled: 1 }))
    const { result } = setup({ getWhatsAppPreviewReload })
    await waitFor(() => expect(result.current.run).toMatchObject({ state: 'running', filled: 1 }))
    expect(getWhatsAppPreviewReload).toHaveBeenCalledWith(CHAT)
  })
})
