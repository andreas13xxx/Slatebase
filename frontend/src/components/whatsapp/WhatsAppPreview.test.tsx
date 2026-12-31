import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AppProvider } from '../../state'
import { WhatsAppMedia } from './WhatsAppMedia'
import { WhatsAppMediaThumb } from './WhatsAppMediaThumb'
import { WhatsAppPreview } from './WhatsAppPreview'
import type { IApiClient } from '../../api'

const CHAT = 'c@s.whatsapp.net'

function renderWith(ui: React.ReactNode, overrides: Record<string, unknown> = {}) {
  const api = {
    fetchWhatsAppMedia: vi.fn(async () => new Blob(['video'])),
    fetchWhatsAppThumb: vi.fn(async () => new Blob(['jpg'], { type: 'image/jpeg' })),
    ...overrides,
  }
  const view = render(<AppProvider apiClient={api as unknown as IApiClient}>{ui}</AppProvider>)
  return { ...view, api }
}

describe('WhatsApp video preview', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
  })

  it('shows the preview of a stored video and fetches the video only after a click', async () => {
    const { api, container } = renderWith(<WhatsAppMedia chatId={CHAT} messageId="V1" mime="video/mp4" name="clip.mp4" thumb />)
    await waitFor(() => expect(container.querySelector('img.whatsapp-preview__img')).not.toBeNull())
    expect(api.fetchWhatsAppThumb).toHaveBeenCalledWith(CHAT, 'V1')
    expect(api.fetchWhatsAppMedia).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /clip\.mp4/ }))
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
    expect(api.fetchWhatsAppMedia).toHaveBeenCalledWith(CHAT, 'V1')
  })

  it('fetches a video without a preview at once, as before', async () => {
    const { api, container } = renderWith(<WhatsAppMedia chatId={CHAT} messageId="V2" mime="video/mp4" name="clip.mp4" />)
    await waitFor(() => expect(container.querySelector('video')).not.toBeNull())
    expect(api.fetchWhatsAppThumb).not.toHaveBeenCalled()
  })

  it('shows a preview with a play symbol but no button for a video that is not on the server', async () => {
    const { container } = renderWith(<WhatsAppPreview chatId={CHAT} messageId="V3" name="clip.mp4" video />)
    expect(await screen.findByRole('img', { name: 'Videovorschau' })).toBeTruthy()
    expect(container.querySelector('.whatsapp-preview__play')).not.toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('shows no error when the preview cannot be fetched', async () => {
    renderWith(<WhatsAppPreview chatId={CHAT} messageId="V4" name="clip.mp4" video />, { fetchWhatsAppThumb: vi.fn(async () => { throw new Error('weg') }) })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('shows [Video] or [Bild] when the preview cannot be loaded', async () => {
    const fail = { fetchWhatsAppThumb: vi.fn(async () => { throw new Error('weg') }) }
    const first = renderWith(<WhatsAppPreview chatId={CHAT} messageId="V7" name="clip.mp4" video />, fail)
    expect(await screen.findByText('[Video]')).toBeTruthy()
    first.unmount()
    renderWith(<WhatsAppPreview chatId={CHAT} messageId="I1" name="pic.jpg" video={false} />, fail)
    expect(await screen.findByText('[Bild]')).toBeTruthy()
  })

  it('names an image preview as an image, with its file name', async () => {
    renderWith(<WhatsAppPreview chatId={CHAT} messageId="I2" name="pic.jpg" video={false} />)
    expect(await screen.findByRole('img', { name: 'Bildvorschau: pic.jpg' })).toBeTruthy()
  })

  it('falls back to the medium in the panel when the preview is gone', async () => {
    const { api, container } = renderWith(<WhatsAppMediaThumb chatId={CHAT} messageId="V8" mime="image/jpeg" name="p.jpg" onOpen={() => {}} thumb />, { fetchWhatsAppThumb: vi.fn(async () => { throw new Error('weg') }) })
    await waitFor(() => expect(api.fetchWhatsAppMedia).toHaveBeenCalledWith(CHAT, 'V8'))
    await waitFor(() => expect(container.querySelector('img.whatsapp-thumb__media')).not.toBeNull())
  })

  it('shows a mark instead of an empty tile in the panel when neither preview nor medium exist', async () => {
    const { api, container } = renderWith(<WhatsAppMediaThumb chatId={CHAT} messageId="V9" mime="" name="c.mp4" onOpen={() => {}} thumb video />, { fetchWhatsAppThumb: vi.fn(async () => { throw new Error('weg') }) })
    await waitFor(() => expect(container.querySelector('.whatsapp-thumb__wait')?.textContent).toBe('!'))
    expect(api.fetchWhatsAppMedia).not.toHaveBeenCalled()
    expect(screen.getByRole('button').getAttribute('aria-label')).toContain('Video')
  })

  it('uses the preview in the media panel instead of fetching the whole video', async () => {
    const { api, container } = renderWith(<WhatsAppMediaThumb chatId={CHAT} messageId="V5" mime="" name="clip.mp4" onOpen={() => {}} thumb video />)
    await waitFor(() => expect(container.querySelector('img.whatsapp-thumb__media')).not.toBeNull())
    expect(container.querySelector('.whatsapp-thumb__play')).not.toBeNull()
    expect(api.fetchWhatsAppMedia).not.toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    const { container } = renderWith(<WhatsAppMedia chatId={CHAT} messageId="V6" mime="video/mp4" name="clip.mp4" thumb />)
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull())
    expect(await axe(container)).toHaveNoViolations()
  })
})
