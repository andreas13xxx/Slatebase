/**
 * Creatures a vault brings along: `<vault>/.obsidian/companion/<id>/creature.svg`.
 *
 * A vault file is untrusted input (shared vaults, git sync, mail import), so the
 * drawing is checked before it is used and then shown only through an `<img>`
 * with a data URL, where a browser never runs script. The check is a second
 * line of defence, not the first.
 *
 * @module companion/customCreature
 */

import type { IApiClient } from '../api'

/** Largest drawing accepted, in characters. */
export const CUSTOM_CREATURE_MAX_CHARS = 64 * 1024

const ID_RE = /^[a-z0-9-]{1,32}$/
const CREATURE_RE = /^custom-([a-z0-9-]{1,32})$/

/** The creature value that names the vault drawing `id`. */
export function customCreatureValue(id: string): string {
  return `custom-${id}`
}

/** The drawing id of a creature value, or null when it is a built-in one. */
export function parseCustomCreature(creature: string): string | null {
  return CREATURE_RE.exec(creature)?.[1] ?? null
}

/** Whether `id` is a valid drawing id (lower-case letters, digits, hyphens). */
export function isCustomCreatureId(id: string): boolean {
  return ID_RE.test(id)
}

/** Vault path of a drawing. */
export function customCreaturePath(id: string): string {
  return `.obsidian/companion/${id}/creature.svg`
}

const FORBIDDEN: readonly RegExp[] = [
  /<\s*script/i,
  /<\s*foreignObject/i,
  /<\s*(iframe|object|embed|audio|video|image|animate|set)\b/i,
  /<!\s*(DOCTYPE|ENTITY)/i,
  /\son[a-z]+\s*=/i,
  /javascript\s*:/i,
  /data\s*:\s*text\/html/i,
  /@import/i,
  // Any link that does not point inside the drawing: `href="#a"` is fine, `href="http://…"` is not.
  /(?:href|src)\s*=\s*["']\s*(?!#)/i,
  /url\(\s*["']?\s*(?!#)/i,
]

/**
 * Whether the text opens with the `<svg` element, after at most an XML prolog,
 * whitespace and comments. A plain scan instead of one nested regex: linear in
 * the text, so a crafted file cannot make the check run for long.
 */
function startsWithSvg(svg: string): boolean {
  let i = 0
  const skipSpace = (): void => { while (i < svg.length && /\s/.test(svg.charAt(i))) i++ }
  if (svg.startsWith('<?xml')) {
    const end = svg.indexOf('?>')
    if (end < 0) return false
    i = end + 2
  }
  skipSpace()
  while (svg.startsWith('<!--', i)) {
    const end = svg.indexOf('-->', i + 4)
    if (end < 0) return false
    i = end + 3
    skipSpace()
  }
  return /^<svg[\s>]/i.test(svg.slice(i, i + 5))
}

/**
 * Checks a drawing and returns it, or null when it is too big, not an SVG or
 * contains anything that could run code or load something from elsewhere.
 */
export function sanitizeCreatureSvg(text: string): string | null {
  if (text.length === 0 || text.length > CUSTOM_CREATURE_MAX_CHARS) return null
  const svg = text.trim()
  if (!startsWithSvg(svg)) return null
  if (!svg.toLowerCase().endsWith('</svg>')) return null
  if (FORBIDDEN.some((re) => re.test(svg))) return null
  return svg
}

/** The drawing as a data URL for an `<img>`. */
export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const cache = new Map<string, Promise<string | null>>()

/**
 * Loads and checks a vault's drawing. The answer is cached per vault and id
 * until {@link forgetCustomCreature} is called; a failed load is not cached.
 *
 * @returns A data URL, or null when the file is missing or fails the check.
 */
export function loadCustomCreature(apiClient: IApiClient, vaultId: string, id: string): Promise<string | null> {
  if (!isCustomCreatureId(id)) return Promise.resolve(null)
  const key = `${vaultId}::${id}`
  const cached = cache.get(key)
  if (cached !== undefined) return cached
  const pending = apiClient
    .fetchFileContent(vaultId, customCreaturePath(id))
    .then((file) => {
      const svg = sanitizeCreatureSvg(file.content)
      return svg === null ? null : svgToDataUrl(svg)
    })
    .catch(() => {
      cache.delete(key)
      return null
    })
  cache.set(key, pending)
  return pending
}

/** Drops the cached drawing, so the next load reads the file again. */
export function forgetCustomCreature(vaultId: string, id: string): void {
  cache.delete(`${vaultId}::${id}`)
}
