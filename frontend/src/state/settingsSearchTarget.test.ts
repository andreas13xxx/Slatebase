import { describe, it, expect, vi, afterEach } from 'vitest'
import { requestSettingsReveal, takePluginRevealRequest } from './settingsSearchTarget'

describe('takePluginRevealRequest', () => {
  afterEach(() => { vi.useRealTimers() })

  it('hands a plugin request over once', () => {
    requestSettingsReveal('plugins', 'Date format', 'p1')
    expect(takePluginRevealRequest()).toEqual({ pluginId: 'p1', text: 'Date format' })
    expect(takePluginRevealRequest()).toBeNull()
  })

  it('ignores requests for the section itself', () => {
    requestSettingsReveal('appearance', 'Sprache')
    expect(takePluginRevealRequest()).toBeNull()
  })

  it('drops a request nobody picked up in time', () => {
    vi.useFakeTimers()
    requestSettingsReveal('plugins', 'Date format', 'p1')
    vi.advanceTimersByTime(20_000)
    expect(takePluginRevealRequest()).toBeNull()
  })
})