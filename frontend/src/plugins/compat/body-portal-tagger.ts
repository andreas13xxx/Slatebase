/**
 * Body portal tagger — gives plugin UI that is mounted straight under
 * `<body>` the `data-plugin-id` its scoped stylesheet needs.
 *
 * CssInjector scopes every plugin rule to `[data-plugin-id="<id>"]`. Plugins
 * that bundle their own UI framework (Excalidraw's React) create portal
 * containers with plain `document.createElement()` and append them to
 * `<body>` from the framework's own update cycle — outside any plugin code,
 * so neither createEl()'s tagging nor `withPluginContext()` reaches them. The
 * plugin's CSS then matches nothing inside the portal (Excalidraw's context
 * menu rendered as bare buttons with full-size icons).
 *
 * Ownership is decided by class name, not by timing: a new direct child of
 * `<body>` without `data-plugin-id` is tagged with plugin X when one of its
 * classes is a *lead class* of X's stylesheet (the first compound of a
 * selector, e.g. `excalidraw` in `.excalidraw .dropdown-menu`) and of no other
 * plugin's. Classes Slatebase's own stylesheets define never count, so the
 * app's own portals (context menu, modals) never pick up plugin CSS.
 * Frameworks usually create the portal empty and set its classes a moment
 * later, so each untagged child is watched for class changes until it is
 * either tagged or removed.
 */

import { OBSIDIAN_HOST_BODY_CLASSES } from './body-classes'
import { warnOnce } from './log'

/** Lead classes per plugin, from its raw (unscoped) styles.css. */
const leadClassesByPlugin = new Map<string, Set<string>>()

let bodyObserver: MutationObserver | null = null
/** Per-element observers waiting for an untagged body child to get its classes. */
const classObservers = new Map<Element, MutationObserver>()

let reservedCache: { sheetCount: number; classes: Set<string> } | null = null

const HOST_BODY_CLASSES = new Set(OBSIDIAN_HOST_BODY_CLASSES)

/** Strip comments, strings and bracket/paren contents that never name the element itself. */
function stripNoise(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
}

/** Remove `[...]` and `(...)` groups (attribute values, `:not(.x)`, `:is(...)`). */
function stripGroups(selector: string): string {
  let out = ''
  let depth = 0
  for (const ch of selector) {
    if (ch === '[' || ch === '(') { depth++; continue }
    if (ch === ']' || ch === ')') { depth = Math.max(0, depth - 1); continue }
    if (depth === 0) out += ch
  }
  return out
}

/** True for a compound that only describes `<html>`/`<body>` (`body`, `.theme-dark`, `body.mod-macos`). */
function isHostCompound(compound: string): boolean {
  const withoutTag = compound.replace(/^(html|body|:root)/, '')
  const classes = withoutTag.match(/\.[\w-]+/g) ?? []
  const rest = withoutTag.replace(/\.[\w-]+/g, '').replace(/:[\w-]+/g, '')
  if (rest.trim() !== '') return false
  if (withoutTag !== compound) return true
  return classes.length > 0 && classes.every((c) => HOST_BODY_CLASSES.has(c.slice(1)))
}

/**
 * Collect the classes of the first non-host compound of every selector in `css`.
 * Exported for tests.
 */
export function extractLeadClasses(css: string): Set<string> {
  const result = new Set<string>()
  const text = stripNoise(css)
  let start = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '}' || ch === ';') { start = i + 1; continue }
    if (ch !== '{') continue
    const selectorText = text.slice(start, i).trim()
    start = i + 1
    if (selectorText === '' || selectorText.startsWith('@')) continue
    for (const alternative of selectorText.split(',')) {
      const compounds = stripGroups(alternative).trim().split(/\s*[>+~]\s*|\s+/).filter(Boolean)
      const lead = compounds.find((c) => !isHostCompound(c))
      if (!lead) continue
      for (const match of lead.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        if (match[1]) result.add(match[1])
      }
    }
  }
  return result
}

/** A stylesheet that belongs to Slatebase itself (bundled CSS), not a plugin, theme or snippet. */
function isOwnStylesheet(sheet: CSSStyleSheet): boolean {
  const owner = sheet.ownerNode
  if (!(owner instanceof Element)) return false
  if (owner.hasAttribute('data-plugin-id') || owner.hasAttribute('data-snippet-id') || owner.hasAttribute('data-slatebase-theme')) {
    return false
  }
  // Dev: Vite injects <style data-vite-dev-id>; build: same-origin <link rel=stylesheet>.
  if (owner instanceof HTMLStyleElement) return owner.hasAttribute('data-vite-dev-id')
  if (owner instanceof HTMLLinkElement) {
    try {
      return new URL(owner.href, window.location.href).origin === window.location.origin
    } catch {
      return false
    }
  }
  return false
}

function collectRuleClasses(rules: CSSRuleList, into: Set<string>): void {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule) {
      for (const match of rule.selectorText.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
        if (match[1]) into.add(match[1])
      }
    }
    const nested = (rule as CSSRule & { cssRules?: CSSRuleList }).cssRules
    if (nested) collectRuleClasses(nested, into)
  }
}

/** Classes defined by Slatebase's own stylesheets; cached until the sheet count changes. */
function getReservedClasses(): Set<string> {
  const sheets = Array.from(document.styleSheets)
  if (reservedCache && reservedCache.sheetCount === sheets.length) return reservedCache.classes
  const classes = new Set<string>()
  for (const sheet of sheets) {
    if (!isOwnStylesheet(sheet)) continue
    try {
      collectRuleClasses(sheet.cssRules, classes)
    } catch {
      // Cross-origin sheet: its rules are not readable and cannot be ours anyway.
    }
  }
  reservedCache = { sheetCount: sheets.length, classes }
  return classes
}

/**
 * The plugin that owns `el` by class name, or `null` when none or more than one does.
 * Exported for tests.
 */
export function resolvePortalOwner(el: Element): string | null {
  if (el.classList.length === 0 || leadClassesByPlugin.size === 0) return null
  const reserved = getReservedClasses()
  const owners = new Set<string>()
  for (const cls of Array.from(el.classList)) {
    if (reserved.has(cls)) continue
    for (const [pluginId, leads] of leadClassesByPlugin) {
      if (leads.has(cls)) owners.add(pluginId)
    }
  }
  if (owners.size === 1) return [...owners][0] ?? null
  if (owners.size > 1) {
    warnOnce(
      `body-portal-ambiguous:${[...owners].sort().join(',')}:${el.className}`,
      `[plugin-compat] <body> child "${el.className}" matches the styles of several plugins (${[...owners].join(', ')}); left untagged, so none of their CSS applies to it.`,
    )
  }
  return null
}

function stopWatching(el: Element): void {
  classObservers.get(el)?.disconnect()
  classObservers.delete(el)
}

/** Tag `el` if its owner is known; otherwise keep watching its classes. */
function tryTag(el: Element): void {
  if (el.hasAttribute('data-plugin-id')) { stopWatching(el); return }
  const owner = resolvePortalOwner(el)
  if (owner) {
    el.setAttribute('data-plugin-id', owner)
    stopWatching(el)
    return
  }
  if (!classObservers.has(el)) {
    const observer = new MutationObserver(() => tryTag(el))
    observer.observe(el, { attributes: true, attributeFilter: ['class', 'data-plugin-id'] })
    classObservers.set(el, observer)
  }
}

function scanBody(): void {
  for (const child of Array.from(document.body.children)) {
    if (child.tagName !== 'SCRIPT' && child.tagName !== 'STYLE') tryTag(child)
  }
}

function ensureObserver(): void {
  if (bodyObserver || typeof MutationObserver === 'undefined') return
  bodyObserver = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of Array.from(record.addedNodes)) {
        if (node instanceof Element && node.tagName !== 'SCRIPT' && node.tagName !== 'STYLE') tryTag(node)
      }
      for (const node of Array.from(record.removedNodes)) {
        if (node instanceof Element) stopWatching(node)
      }
    }
  })
  bodyObserver.observe(document.body, { childList: true })
}

/** Register a plugin's raw stylesheet so its `<body>` portals can be attributed to it. */
export function registerPluginPortalClasses(pluginId: string, css: string): void {
  if (typeof document === 'undefined' || !document.body) return
  leadClassesByPlugin.set(pluginId, extractLeadClasses(css))
  ensureObserver()
  scanBody()
}

/** Forget a plugin's lead classes (its CSS was removed). Already-tagged elements keep their tag. */
export function unregisterPluginPortalClasses(pluginId: string): void {
  leadClassesByPlugin.delete(pluginId)
  if (leadClassesByPlugin.size === 0) resetBodyPortalTagger()
}

/** Disconnect every observer and drop all state. */
export function resetBodyPortalTagger(): void {
  bodyObserver?.disconnect()
  bodyObserver = null
  for (const observer of classObservers.values()) observer.disconnect()
  classObservers.clear()
  leadClassesByPlugin.clear()
  reservedCache = null
}
