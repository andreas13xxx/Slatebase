/**
 * The app's single Moment instance and its locales.
 *
 * Obsidian ships Moment with all ~130 locales, and plugins may switch to any of
 * them. Bundling `moment-with-locales` put all of them into the startup
 * download (about 380 KB), although Slatebase itself only speaks German and
 * English. Now German is loaded with the app (English is built into Moment),
 * and every other locale sits in one lazy chunk that {@link loadAllMomentLocales}
 * loads before the first plugin bundle evaluates — the same moment the plugin
 * loader warms the icon cache. A plugin therefore still finds every locale.
 *
 * `moment` resolves to `moment/dist/moment.js` (alias in `vite.config.ts`), the
 * file the locale modules below import as `../moment`, so they register on
 * this very instance.
 */

import moment from 'moment'
import 'moment/dist/locale/de'

// Defining a locale makes it the global one. Keep Moment's own default until
// someone asks for a locale, as `moment-with-locales` did.
moment.locale('en')

const LAZY_LOCALES = import.meta.glob(['/node_modules/moment/dist/locale/*.js', '!/node_modules/moment/dist/locale/de.js'])

/** The locale the app asked for last; re-applied once all locales are in. */
let requestedLocale: string | null = null
let allLocalesPromise: Promise<void> | null = null

/**
 * Sets the global Moment locale. A locale that is not loaded yet falls back to
 * what Moment has until {@link loadAllMomentLocales} applies it.
 */
export function setMomentLocale(locale: string): void {
  requestedLocale = locale
  moment.locale(locale)
}

/**
 * Loads every Moment locale once per session. Defining a locale switches to
 * it, so afterwards the locale the app asked for last is set again (or the one
 * from before the load, if the app never asked).
 */
export function loadAllMomentLocales(): Promise<void> {
  allLocalesPromise ??= (async () => {
    const before = moment.locale()
    await Promise.all(Object.values(LAZY_LOCALES).map((load) => load().catch((err: unknown) => {
      console.warn(`[moment] A locale file did not load (${err instanceof Error ? err.message : String(err)}); that language falls back to English dates`)
    })))
    moment.locale(requestedLocale ?? before)
  })()
  return allLocalesPromise
}

export { moment }
