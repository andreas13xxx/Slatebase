/**
 * Members of Obsidian's undocumented `App` that do not depend on a plugin's own shims.
 *
 * Two objects present `app` to plugins: each plugin's `AppShim` and the bootstrap `window.app`
 * stub (views driven through `createFileView` and libraries reading the global). Both take their
 * members from `createAppInternals()`, so a plugin finds the same API whichever it reaches.
 * Source of the member list: `@obsidian-typings/obsidian-public-1.15.1`.
 *
 * Every member is either implemented, or answers honestly (`warnNoOp`) when the browser cannot
 * provide it — never a silent no-op.
 */
import { buildDeepLink } from '../../deep-link/deepLink'
import { getFoldVault, loadFileFolds, saveFileFolds, type FoldedLine } from '../../editor/foldPersistence'
import { APPEARANCE_CONFIG_DEFAULTS } from '@slatebase/shared-contracts'
import { SPELLCHECK_LANGUAGES } from '../../editor/spellcheck/protocol'
import { getAppearanceValue, updateAppearance } from '../../state/vaultAppearanceStore'
import { getAppConfigValue } from '../../state/vaultAppConfigStore'
import { debugOnce, warnNoOp } from './log'
import { addAppSettingTab, pluginSettingTabs, removeAppSettingTab, SettingTabRegistry } from './setting-tab-registry'
import { requestSettingsReveal } from '../../state/settingsSearchTarget'

type FileLike = { path?: string } | string | null | undefined

function pathOf(file: FileLike): string | null {
  const path = typeof file === 'string' ? file : file?.path
  return path ? path : null
}

/** Wikilink text a dragged file drops into an editor: `[[Folder/Note]]` (no `.md`). */
function wikilinkFor(path: string): string {
  return `[[${path.replace(/\.md$/i, '')}]]`
}

function startDrag(evt: DragEvent, text: string): void {
  evt.dataTransfer?.setData('text/plain', text)
  if (evt.dataTransfer) evt.dataTransfer.effectAllowed = 'all'
}

/** Desktop-only methods: honest `warn` plus the answer a caller can act on. */
function desktopOnly<A extends unknown[], R>(method: string, detail: string, result: R): (...args: A) => R {
  return () => {
    warnNoOp('App', method, detail)
    return result
  }
}

/** Writes `appearance.json`; a refused write (no write access, invalid file) is warned about, not swallowed. */
function persistAppearance(method: string, change: Parameters<typeof updateAppearance>[0]): void {
  updateAppearance(change).catch((error: unknown) => {
    warnNoOp('App', method, `appearance.json could not be written: ${error instanceof Error ? error.message : String(error)}`)
  })
}

/** An `update*()` hook whose effect Slatebase already derives from `appearance.json`. */
function derivedFromAppearance(method: string): () => void {
  return () => {
    debugOnce(`app::${method}`, `[App] ${method}() has nothing to do: Slatebase applies appearance.json changes itself.`)
  }
}

/**
 * A class, not an object literal: plugins patch `app.dragManager.constructor.prototype` (float-search
 * wraps `dragFile` with monkey-around). A literal's constructor is `Object`, so the patch landed on
 * `Object.prototype` and put a broken `dragFile` on every object in the page.
 */
class DragManager {
  /** Obsidian's currently running drag payload; `null` while nothing is dragged. */
  draggable: unknown = null
  dragFile(evt: DragEvent, file: FileLike, _sourcePath?: string): unknown {
    const path = pathOf(file)
    if (path) startDrag(evt, wikilinkFor(path))
    return { source: 'file', type: 'file', file, title: path ?? '' }
  }
  dragFiles(evt: DragEvent, files: FileLike[], _sourcePath?: string): unknown {
    const paths = files.map(pathOf).filter((p): p is string => p !== null)
    if (paths.length > 0) startDrag(evt, paths.map(wikilinkFor).join('\n'))
    return { source: 'files', type: 'files', files, title: `${paths.length}` }
  }
  dragLink(evt: DragEvent, linkText: string, _sourcePath?: string, title?: string): unknown {
    startDrag(evt, `[[${linkText}]]`)
    return { source: 'link', type: 'link', linktext: linkText, title: title ?? linkText }
  }
  onDragStart(evt: DragEvent, draggable: unknown): void {
    const text = (draggable as { linktext?: string; file?: FileLike } | null)
    const path = pathOf(text?.file)
    if (path) startDrag(evt, wikilinkFor(path))
    else if (text?.linktext) startDrag(evt, `[[${text.linktext}]]`)
  }
  handleDrop(): void {
    warnNoOp('App.dragManager', 'handleDrop', 'Slatebase has no drop-target registry; handle `drop` on the element directly.')
  }
}

function createDragManager(): DragManager {
  return new DragManager()
}

/** A class for the same reason as `DragManager`: `constructor.prototype` must not be `Object.prototype`. */
class FoldManager {
  // Obsidian persists per-file fold state here. Slatebase's editor keeps the same list per vault
  // and file (`editor/foldPersistence.ts`), so a plugin reads and writes what the editor restores.
  load(file: { path?: string } | null): { folds: FoldedLine[]; lines: number } | null {
    const vaultId = getFoldVault()
    if (!vaultId || !file?.path) return null
    return loadFileFolds(vaultId, file.path)
  }
  save(file: { path?: string } | null, foldInfo: { folds?: FoldedLine[]; lines?: number } | null): void {
    const vaultId = getFoldVault()
    if (!vaultId || !file?.path) return
    const folds = Array.isArray(foldInfo?.folds) ? foldInfo.folds.map(({ from, to }) => ({ from, to })) : []
    saveFileFolds(vaultId, file.path, { folds, lines: foldInfo?.lines ?? 0 })
  }
  getFolds(file: { path?: string } | null): FoldedLine[] {
    const vaultId = getFoldVault()
    return vaultId && file?.path ? loadFileFolds(vaultId, file.path)?.folds ?? [] : []
  }
}

function createFoldManager(): FoldManager {
  return new FoldManager()
}

/** Deep link to a vault file (`/open?vault=…&file=…`), the Slatebase counterpart of `obsidian://open`. */
function getObsidianUrl(file: FileLike): string {
  const vaultId = getFoldVault()
  const path = pathOf(file)
  if (!vaultId) {
    warnNoOp('App', 'getObsidianUrl', 'No vault is open, so there is no link to build.')
    return ''
  }
  return buildDeepLink(window.location.origin, vaultId, path ?? undefined)
}


/** Runs a command of the shared registry through `window.app.commands`, as plugins do. */
function runAppCommand(id: string): boolean {
  const commands = (window as unknown as { app?: { commands?: { executeCommandById?: (id: string) => boolean } } }).app?.commands
  return commands?.executeCommandById?.(id) ?? false
}

/**
 * `app.setting` — Obsidian's Settings modal controller (undocumented but used by plugins to steer
 * users to their own tab, or to register one: Custom Attachment Location, Operon).
 * Tabs live in the shared `pluginSettingTabs` list that `SettingTabRegistry` keeps, so a tab
 * added here shows up in the plugin's settings like one added through `Plugin.addSettingTab()`.
 */
export function createSettingController() {
  return {
    /** No settings tab is ever open from a plugin's point of view. */
    activeTab: null as unknown,
    /** Tabs of loaded community plugins (Obsidian: `app.setting.pluginTabs`). */
    pluginTabs: pluginSettingTabs,
    /** Core settings tabs (Obsidian: `app.setting.settingTabs`). Slatebase has none, so plugins always see an empty list. */
    settingTabs: [] as unknown[],
    /** Opens Slatebase's settings (the `app:open-settings` command). */
    open: (): void => {
      if (!runAppCommand('app:open-settings')) {
        warnNoOp('app.setting', 'open', 'The `app:open-settings` command is not registered, so the settings cannot be opened.')
      }
    },
    /** Closes Slatebase's settings (App.tsx listens for the event and closes the panel). */
    close: (): void => { window.dispatchEvent(new CustomEvent('slatebase:close-settings')) },
    /**
     * Opens the settings at a plugin's own tab (Obsidian: the tab's id is the plugin id) by asking the
     * plugin page to show that plugin's settings dialog. Other ids are Obsidian's core tabs, which
     * Slatebase does not have; the settings open where the user left them and the return value is `false`.
     * `true` means the plugin's tab was opened.
     */
    openTabById: (id: string): boolean => {
      if (SettingTabRegistry.current?.has(id)) {
        requestSettingsReveal('plugins', '', id)
        window.dispatchEvent(new CustomEvent('slatebase:open-settings', { detail: { category: 'vault', section: 'plugins' } }))
        return true
      }
      if (!runAppCommand('app:open-settings')) {
        warnNoOp('app.setting', 'openTabById', 'The `app:open-settings` command is not registered, so the settings cannot be opened.')
      } else {
        warnNoOp('app.setting', 'openTabById', `"${id}" is not a loaded plugin's settings tab; the settings opened where they were left.`)
      }
      return false
    },
    addSettingTab: (tab: unknown): void => addAppSettingTab(tab),
    removeSettingTab: (tab: unknown): void => removeAppSettingTab(tab),
  }
}

/** The app's UI language (Obsidian: `app.locale`); same source as `getLanguage()`. */
function currentLocale(): string {
  return (window.obsidian as { getLanguage?: () => string } | undefined)?.getLanguage?.() ?? (localStorage.getItem('language') || navigator.language?.split('-')[0] || 'en')
}

/** Names of the members `createAppInternals()` provides — for the `AppShim` proxy's emulated set. */
export const APP_INTERNAL_NAMES = [
  'foldManager', 'dragManager', 'setting', 'locale', 'nextFrame', 'onNextFrame', 'title', 'getAppTitle',
  'getObsidianUrl', 'copyObsidianUrl', 'isVimEnabled', 'debugMode',
  'getSpellcheckLanguages', 'setSpellcheckLanguages', 'getBaseFontSize', 'setBaseFontSize',
  'setAccentColor', 'updateAccentColor', 'updateFontSize', 'updateFontFamily', 'updateTheme',
  'updateInlineTitleDisplay', 'updateViewHeaderDisplay', 'updateRibbonDisplay', 'updateTabSize',
  'enableCssTransition', 'disableCssTransition',
  'importAttachments', 'importDirectory', 'fixFileLinks', 'garbleText',
  'openWithDefaultApp', 'showInFolder', 'openVaultChooser', 'relaunch', 'registerQuitHook',
  'emulateMobile', 'getWebviewPartition', 'openHelp',
] as const

/**
 * Builds the shared internal members. Returns a fresh object whose property *descriptors* are meant
 * to be copied (`Object.defineProperties`), so the `title` getter stays live.
 */
export function createAppInternals(): Record<string, unknown> {
  const internals: Record<string, unknown> = {
    foldManager: createFoldManager(),
    setting: createSettingController(),
    get locale(): string { return currentLocale() },
    dragManager: createDragManager(),

    // ── Frame scheduling (utility methods) ──
    nextFrame: (): Promise<void> => new Promise(resolve => requestAnimationFrame(() => resolve())),
    onNextFrame: (callback: () => void): void => { requestAnimationFrame(() => callback()) },

    getAppTitle: (): string => document.title,

    // ── Links ──
    getObsidianUrl,
    copyObsidianUrl: async (file: FileLike): Promise<boolean> => {
      const url = getObsidianUrl(file)
      if (!url) return false
      try {
        await navigator.clipboard.writeText(url)
        return true
      } catch (err) {
        warnNoOp('App', 'copyObsidianUrl', `The browser refused clipboard access: ${String(err)}`)
        return false
      }
    },

    // ── Answered from the vault's settings, or truthfully when Slatebase has no such feature ──
    isVimEnabled: (): boolean => getAppConfigValue('vimMode'),
    debugMode: (enabled?: boolean): void => {
      debugOnce('app::debugMode', `[App] debugMode(${String(enabled)}) ignored: Slatebase has no Obsidian debug mode.`)
    },

    // ── Spellcheck: Slatebase has its own (editor/spellcheck); it offers its own dictionaries, not the OS ones ──
    getSpellcheckLanguages: (): string[] => [...SPELLCHECK_LANGUAGES],
    setSpellcheckLanguages: desktopOnly('setSpellcheckLanguages', 'Slatebase picks the spellcheck language per editor, not from OS dictionaries.', undefined),

    // ── Appearance. The setters write `.obsidian/appearance.json`, the file Settings → Appearance edits
    //    (needs write access). The update* hooks re-apply a setting to the UI; Slatebase derives all of that
    //    from appearance.json itself, so they have nothing to trigger and say so once. ──
    getBaseFontSize: (): number => getAppearanceValue('baseFontSize'),
    setBaseFontSize: (size: number): void => {
      const next = Math.round(Number(size))
      if (!Number.isFinite(next)) {
        warnNoOp('App', 'setBaseFontSize', `"${String(size)}" is not a number; the font size is unchanged.`)
        return
      }
      persistAppearance('setBaseFontSize', { baseFontSize: next === APPEARANCE_CONFIG_DEFAULTS.baseFontSize ? null : next })
    },
    setAccentColor: (color: string): void => {
      persistAppearance('setAccentColor', { accentColor: color === '' ? null : color })
    },
    updateAccentColor: derivedFromAppearance('updateAccentColor'),
    updateFontSize: derivedFromAppearance('updateFontSize'),
    updateFontFamily: derivedFromAppearance('updateFontFamily'),
    updateTheme: derivedFromAppearance('updateTheme'),
    updateInlineTitleDisplay: derivedFromAppearance('updateInlineTitleDisplay'),
    updateViewHeaderDisplay: derivedFromAppearance('updateViewHeaderDisplay'),
    updateRibbonDisplay: derivedFromAppearance('updateRibbonDisplay'),
    updateTabSize: derivedFromAppearance('updateTabSize'),
    enableCssTransition: derivedFromAppearance('enableCssTransition'),
    disableCssTransition: derivedFromAppearance('disableCssTransition'),

    // ── Import helpers behind Obsidian's attachment/import UI ──
    importAttachments: desktopOnly('importAttachments', 'Use the upload route (drag & drop / paste) instead.', undefined),
    importDirectory: desktopOnly('importDirectory', 'Use the vault import (Settings → Import) instead.', undefined),
    fixFileLinks: desktopOnly('fixFileLinks', 'Link migration runs on the server when a file is renamed or moved.', undefined),
    // Obsidian scrambles text for screenshots: letters stay letters (case kept), digits stay digits,
    // whitespace and punctuation stay put, so the layout is unchanged. Deterministic per character.
    garbleText: (text: string): string =>
      text.replace(/\p{L}|\p{N}/gu, (ch) => {
        if (/\p{N}/u.test(ch)) return String((ch.codePointAt(0)! * 7 + 3) % 10)
        const offset = (ch.codePointAt(0)! * 13 + 5) % 26
        const letter = String.fromCharCode(97 + offset)
        return ch === ch.toUpperCase() && ch !== ch.toLowerCase() ? letter.toUpperCase() : letter
      }),

    // ── Desktop-only: the browser cannot do this ──
    openWithDefaultApp: desktopOnly('openWithDefaultApp', 'A web app cannot open files in a desktop application.', undefined),
    showInFolder: desktopOnly('showInFolder', 'A web app cannot reveal files in the OS file manager.', undefined),
    openVaultChooser: desktopOnly('openVaultChooser', 'Switch vaults in the File Explorer instead.', undefined),
    relaunch: desktopOnly('relaunch', 'Reload the page instead.', undefined),
    registerQuitHook: desktopOnly('registerQuitHook', 'There is no application quit in a browser.', undefined),
    emulateMobile: desktopOnly('emulateMobile', 'Slatebase follows the window width; resize the window instead.', undefined),
    getWebviewPartition: desktopOnly('getWebviewPartition', 'There is no Electron webview partition in a browser.', ''),
    openHelp: desktopOnly('openHelp', 'There is no built-in help vault window.', undefined),
  }
  Object.defineProperty(internals, 'title', {
    get: (): string => document.title,
    enumerable: true,
    configurable: true,
  })
  return internals
}
