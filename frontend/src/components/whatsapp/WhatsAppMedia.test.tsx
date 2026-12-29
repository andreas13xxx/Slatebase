import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AppProvider } from '../../state'
import { WhatsAppMedia } from './WhatsAppMedia'
import type { IApiClient } from '../../api'

function renderMedia(mime: string, fetchMedia = vi.fn(async () => new Blob(['x']))) {
  const api = { fetchWhatsAppMedia: fetchMedia }
  const view = render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <WhatsAppMedia chatId="c@s.whatsapp.net" messageId="M1" mime={mime} name="datei.bin" />
    </AppProvider>,
  )
  return { ...view, api }
}

describe('WhatsAppMedia', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:media')
    URL.revokeObjectURL = vi.fn()
  })

  it('shows an image, audio and video inline from the fetched file', async () => {
    const image = renderMedia('image/jpeg')
    expect(await screen.findByRole('img', { name: 'datei.bin' })).toBeTruthy()
    expect(image.api.fetchWhatsAppMedia).toHaveBeenCalledWith('c@s.whatsapp.net', 'M1')
    image.unmount()
    const audio = renderMedia('audio/ogg')
    await waitFor(() => expect(audio.container.querySelector('audio')).not.toBeNull())
    audio.unmount()
    const video = renderMedia('video/mp4')
    await waitFor(() => expect(video.container.querySelector('video')).not.toBeNull())
  })

  it('offers anything else as a download and frees the file when it goes away', async () => {
    const view = renderMedia('application/octet-stream')
    const link = (await screen.findByRole('link')) as HTMLAnchorElement
    expect(link.getAttribute('download')).toBe('datei.bin')
    expect(link.getAttribute('href')).toBe('blob:media')
    view.unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:media')
  })

  it('says why a medium could not be loaded', async () => {
    renderMedia('image/png', vi.fn(async () => { throw new Error('Datei weg') }))
    expect((await screen.findByRole('alert')).textContent).toContain('Datei weg')
  })

  it('has no axe violations', async () => {
    const { container } = renderMedia('image/png')
    await screen.findByRole('img')
    expect(await axe(container)).toHaveNoViolations()
  })
})
