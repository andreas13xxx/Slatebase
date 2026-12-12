/**
 * `window.electron` for plugins that read it off `activeWindow` (Iconic asks
 * `activeWindow.electron.remote.getCurrentWindow().isMaximized()` to pick the title-bar icon).
 * A browser has no Electron window, so the stub describes a plain, never maximized window and
 * warns once for every other call, so a missing feature stays visible in the console.
 *
 * @module electron-window-stub
 */
import { warnOnce } from './log'

/** Answers of the window state queries a browser tab can give honestly. */
const WINDOW_STATE: Record<string, boolean> = {
  isMaximized: false,
  isMinimized: false,
  isFullScreen: false,
  isFocused: true,
  isVisible: true,
}

/** Build the fake Electron BrowserWindow handed out by `remote.getCurrentWindow()`. */
function createBrowserWindowStub(): Record<string, unknown> {
  return new Proxy({}, {
    get(_target, prop): unknown {
      if (typeof prop !== 'string' || prop === 'then') return undefined
      if (prop in WINDOW_STATE) return () => WINDOW_STATE[prop]
      return (): undefined => {
        warnOnce(`electron-window:${prop}`, `[electron] A plugin calls electron.remote.getCurrentWindow().${prop}() — a browser has no Electron window, so nothing happens.`)
        return undefined
      }
    },
  })
}

/** The object installed as `window.electron`. */
export function createElectronWindowStub(): { remote: { getCurrentWindow(): Record<string, unknown> } } {
  return { remote: { getCurrentWindow: createBrowserWindowStub } }
}

/** Install `window.electron` unless something already provides it. */
export function installElectronWindowStub(): void {
  const w = window as unknown as { electron?: unknown }
  if (!w.electron) w.electron = createElectronWindowStub()
}
