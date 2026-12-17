import { afterEach, describe, expect, it, vi } from 'vitest'

const showToast = vi.fn()
vi.mock('../components/ToastNotification', () => ({ showToast: (...args: unknown[]) => showToast(...args) }))

import { clipboardFailure, toastFailure, warnFailure } from './reportFailure'

afterEach(() => {
  vi.restoreAllMocks()
  showToast.mockClear()
})

describe('reportFailure', () => {
  it('warnFailure logs the context, the message and the consequence, without a toast', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    warnFailure('activity', new Error('boom'), 'the heatmap stays empty')
    expect(warn).toHaveBeenCalledWith('[activity] boom (the heatmap stays empty)')
    expect(showToast).not.toHaveBeenCalled()
  })

  it('warnFailure reads the message of an API error object', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    warnFailure('x', { code: 'E', message: 'from server' })
    expect(warn).toHaveBeenCalledWith('[x] from server')
  })

  it('toastFailure logs and shows an error toast with the message', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    toastFailure('shares', new Error('HTTP 500'))
    expect(warn).toHaveBeenCalledOnce()
    expect(showToast).toHaveBeenCalledWith('error', expect.stringContaining('HTTP 500'))
  })

  it('clipboardFailure logs and tells the user the browser refused', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    clipboardFailure(new Error('NotAllowedError'))
    expect(warn).toHaveBeenCalledOnce()
    expect(showToast).toHaveBeenCalledWith('error', expect.any(String))
  })
})
