import { describe, it, expect } from 'vitest'
import { moment, setMomentLocale, loadAllMomentLocales } from './momentLocales'

describe('momentLocales', () => {
  it('ships German and English with the app', () => {
    expect(moment.locales()).toEqual(expect.arrayContaining(['en', 'de']))
    setMomentLocale('de')
    expect(moment.locale()).toBe('de')
    setMomentLocale('en')
    expect(moment.locale()).toBe('en')
  })

  it('loads every other locale lazily and applies the locale the app asked for last', async () => {
    setMomentLocale('fr')
    // Not loaded yet: Moment keeps the locale it had.
    expect(moment.locale()).toBe('en')

    const loading = loadAllMomentLocales()
    // The app switches while the locales are still loading.
    setMomentLocale('ja')
    await loading

    expect(moment.locales()).toEqual(expect.arrayContaining(['fr', 'ja', 'zh-cn']))
    expect(moment.locale()).toBe('ja')
    expect(loadAllMomentLocales()).toBe(loading)
  })
})
