import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadAvatar, resetWhatsAppAvatars, settled } from './avatar-cache'
import type { IApiClient } from '../../api'

function apiWith(fetchAvatar: (id: string) => Promise<Blob | null>) {
  return { fetchWhatsAppAvatar: vi.fn(fetchAvatar) } as unknown as IApiClient & { fetchWhatsAppAvatar: ReturnType<typeof vi.fn> }
}

describe('avatar-cache', () => {
  beforeEach(() => {
    resetWhatsAppAvatars()
    URL.createObjectURL = vi.fn(() => 'blob:one')
    URL.revokeObjectURL = vi.fn()
  })

  it('shares one request and one object URL between simultaneous asks for a chat', async () => {
    const api = apiWith(async () => new Blob(['x']))
    const [a, b, c] = await Promise.all([loadAvatar(api, 'a'), loadAvatar(api, 'a'), loadAvatar(api, 'a')])
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(1)
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
    expect([a, b, c]).toEqual(['blob:one', 'blob:one', 'blob:one'])
    expect(settled.get('a')).toBe('blob:one')
  })

  it('asks again after a failure', async () => {
    let fail = true
    const api = apiWith(async () => { if (fail) throw new Error('down'); return null })
    await expect(loadAvatar(api, 'a')).rejects.toThrow('down')
    fail = false
    await expect(loadAvatar(api, 'a')).resolves.toBeNull()
    expect(api.fetchWhatsAppAvatar).toHaveBeenCalledTimes(2)
  })
})
