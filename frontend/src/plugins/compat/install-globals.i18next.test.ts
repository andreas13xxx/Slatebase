import { describe, it, expect } from 'vitest'
import { installObsidianGlobals } from './install-globals'

installObsidianGlobals()

describe('window.i18next', () => {
  it('is provided so plugins can call createInstance() at bundle top level', () => {
    const i18n = (window as unknown as { i18next?: Record<string, unknown> }).i18next
    expect(i18n).toBeDefined()
    expect(typeof i18n?.['createInstance']).toBe('function')
    expect(typeof i18n?.['getFixedT']).toBe('function')
  })

  it('exposes a language and a working instance (Latex Suite startup pattern)', () => {
    const i18n = (window as unknown as { i18next: { language?: string; createInstance(): { init(o: object): unknown; getFixedT(l: string | null, ns: string): unknown } } }).i18next
    expect(typeof i18n.language).toBe('string')
    const inst = i18n.createInstance()
    inst.init({ lng: 'en', fallbackLng: 'en' })
    expect(typeof inst.getFixedT(null, 'settings')).toBe('function')
  })
})
