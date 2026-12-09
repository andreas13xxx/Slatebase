/**
 * Searchable texts of a plugin's settings tab. A tab only exists as DOM once it has drawn itself, so the texts are
 * collected by drawing it once into an off-screen host (attached to the document, as plugins require — see
 * `setting-tab-mount.ts`), reading the setting names, descriptions and headings, and hiding it again. One probe at a
 * time; the result is cached per plugin and version.
 *
 * @module plugin-settings-search
 */

import { mountSettingTab, type MountableSettingTab } from './setting-tab-mount'

/** Shape of a plugin settings tab as far as the probe needs it. */
export interface ProbeableSettingTab extends MountableSettingTab {
  display(): void
  hide?(): void
  getSettingDefinitions?(): unknown[]
}

/** How long a tab gets to finish async drawing before its DOM is read. */
const SETTLE_MS = 300

/** Elements of a drawn settings tab that carry user-visible setting text. */
const TEXT_SELECTOR = '.setting-item-name, .setting-item-description, .setting-item-heading, h1, h2, h3, h4'

const cache = new Map<string, string[]>()
let queue: Promise<unknown> = Promise.resolve()

/** Drops cached texts (all, or one plugin), e.g. after a plugin was updated. */
export function clearPluginSettingsIndex(pluginId?: string): void {
  if (pluginId === undefined) {
    cache.clear()
    return
  }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${pluginId}@`)) cache.delete(key)
  }
}

function collectTexts(root: HTMLElement): string[] {
  const texts = new Set<string>()
  for (const el of Array.from(root.querySelectorAll<HTMLElement>(TEXT_SELECTOR))) {
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim()
    if (text !== '' && text.length <= 300) texts.add(text)
  }
  return [...texts]
}

/**
 * Draws the tab off-screen and reads its texts. Returns null when nothing trustworthy came out: the tab is in use in
 * the settings dialog (it must not be touched), drawing threw (e.g. the plugin is not ready yet), or the dialog took
 * the tab while it was being drawn. Callers must not cache null.
 */
async function probe(tab: ProbeableSettingTab): Promise<string[] | null> {
  if (tab.containerEl.isConnected) return null
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('inert', '')
  Object.assign(host.style, { position: 'fixed', left: '-10000px', top: '0', width: '640px', visibility: 'hidden', pointerEvents: 'none' })
  document.body.appendChild(host)
  try {
    let drawn: Promise<void> = Promise.resolve()
    mountSettingTab(host, tab, () => {
      const defs = tab.getSettingDefinitions?.()
      if (Array.isArray(defs) && defs.length > 0) {
        drawn = import('./declarative-settings-renderer').then(({ renderSettingDefinitions }) => {
          renderSettingDefinitions(
            defs as import('./declarative-settings-renderer').SettingDefinitionItem[],
            tab.containerEl,
            tab as unknown as import('./declarative-settings-renderer').IDeclarativeSettingTab,
          )
        })
      } else {
        tab.display()
      }
    })
    await drawn
    await new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS))
    // The settings dialog may have mounted this tab meanwhile: then it is not ours any more.
    if (tab.containerEl.parentElement !== host) return null
    return collectTexts(tab.containerEl)
  } catch {
    return null
  } finally {
    if (tab.containerEl.parentElement === host) {
      try { tab.hide?.() } catch { /* a tab that fails to hide must not break the search */ }
      tab.containerEl.replaceChildren()
    }
    host.remove()
  }
}

/**
 * Returns the searchable texts of a plugin's settings tab. A found result is cached; a failed or empty probe is not,
 * so the next search tries again. A tab that is currently shown in the settings dialog is left alone and yields an
 * empty list, so the dialog's DOM is never disturbed.
 */
export function indexPluginSettings(pluginId: string, version: string, tab: ProbeableSettingTab): Promise<string[]> {
  const key = `${pluginId}@${version}`
  const cached = cache.get(key)
  if (cached !== undefined) return Promise.resolve(cached)
  const run = queue.then(async () => {
    const again = cache.get(key)
    if (again !== undefined) return again
    const texts = await probe(tab)
    if (texts === null || texts.length === 0) return []
    cache.set(key, texts)
    return texts
  })
  queue = run.catch(() => undefined)
  return run
}
