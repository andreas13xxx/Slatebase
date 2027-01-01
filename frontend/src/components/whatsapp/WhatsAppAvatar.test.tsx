import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'
import { dispatchWhatsAppUpdate } from '../../state/whatsappBridge'
import { AppProvider } from '../../state'
import { WhatsAppAvatar } from './WhatsAppAvatar'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient } from '../../api'

function renderAvatars(api: object, count: number, props: Partial<React.ComponentProps<typeof WhatsAppAvatar>> = {}) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      {Array.from({ length: count }, (_, i) => <WhatsAppAvatar key={i} chatId="1@s.whatsapp.net" name="Bob" isGroup={false} {...props} />)}
    </AppProvider>,
  )
}

describe('WhatsAppAvatar', () => {
  beforeEach(() => {
    resetWhatsAppAvatars()
    URL.createObjectURL = vi.fn(() => 'blob:a')
    URL.revokeObjectURL = vi.fn()
  })

  it('fetches the picture of a known chat once, even for several mounts', async () => {
    const api = { fetchWhatsAppAvatar: vi.fn(async () => new Blob(['x'])) }
    const { container } = renderAvatars(api, 3)
    await waitFor(() => expect(container.querySelectorAll('img.whatsapp-avatar__img')).toHaveLength(3))
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('loads the picture again when the phone says it changed', async () => {
    const api = { fetchWhatsAppAvatar: vi.fn(async () => new Blob(['x'])) }
    const { container } = renderAvatars(api, 2)
    await waitFor(() => expect(container.querySelectorAll('img.whatsapp-avatar__img')).toHaveLength(2))
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(1)
    act(() => { dispatchWhatsAppUpdate({ kind: 'avatar', chatId: '1@s.whatsapp.net' }) })
    await waitFor(() => expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(2))
    // Another chat's change does not matter.
    act(() => { dispatchWhatsAppUpdate({ kind: 'avatar', chatId: '2@s.whatsapp.net' }) })
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(2)
  })

  it('asks for no picture when none can exist, and colours the initial from the colour key', () => {
    const api = { fetchWhatsAppAvatar: vi.fn(async () => null) }
    const { container } = renderAvatars(api, 1, { picture: false, colorKey: 'Bob' })
    expect(api.fetchWhatsAppAvatar).not.toHaveBeenCalled()
    const el = container.querySelector('.whatsapp-avatar') as HTMLElement
    expect(el.classList.contains('whatsapp-avatar--colored')).toBe(true)
    expect(el.style.getPropertyValue('--avatar-hue')).not.toBe('')
    expect(el.style.background).toBe('')
    expect(el.textContent).toBe('B')
  })

  it('stays neutral without a colour key', () => {
    const { container } = renderAvatars({ fetchWhatsAppAvatar: vi.fn() }, 1, { picture: false })
    expect(container.querySelector('.whatsapp-avatar--colored')).toBeNull()
  })
})
