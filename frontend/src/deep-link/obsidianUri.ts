/**
 * Maps an `obsidian://` link to what Slatebase does with it: `obsidian://open?…` (and the shorthand
 * `obsidian://vault/<name>/<file>`) become a deep link (`/open?…`), any other action becomes a
 * protocol action (`/obsidian?action=…`), which a plugin handler or a built-in action runs only
 * after the user confirms (or, for read-only ones such as `search`, at once).
 *
 * @module deep-link/obsidianUri
 */

import { DEEP_LINK_PATH, parseDeepLink, type DeepLinkTarget } from './deepLink'
import { PROTOCOL_ACTION_PATH, parseProtocolAction, type ProtocolActionRequest } from './protocolAction'

/** What an `obsidian://` link asks for. */
export type ObsidianRoute =
  | { kind: 'open'; target: DeepLinkTarget; path: string }
  | { kind: 'action'; request: ProtocolActionRequest; path: string }

/** A trailing `.ext` that looks like a file extension (starts with a letter): `Plan.md` yes, `v1.2` and `Dr. Smith` no. */
const FILE_EXTENSION_RE = /\.[A-Za-z][A-Za-z0-9]{0,7}$/

/**
 * Obsidian lets a link leave out the `.md` of a note (`file=Projects/Plan`). A name that does not
 * end in a file extension gets one (`Meeting 1.5 notes` and `v1.2 release` are note names, not
 * files); an anchor (`Plan#Heading`) stays behind it.
 * shortcut: a bare name is taken as a path from the vault root; Obsidian would also search the
 * whole vault for it. Upgrade by resolving the name against the directory tree before opening.
 */
function withNoteExtension(file: string): string {
  const hash = file.indexOf('#')
  const name = hash === -1 ? file : file.slice(0, hash)
  const anchor = hash === -1 ? '' : file.slice(hash)
  const last = name.split('/').pop() ?? ''
  if (last === '' || FILE_EXTENSION_RE.test(last)) return file
  return `${name}.md${anchor}`
}

/**
 * `obsidian://vault/<name>/<path>`: the vault name is the first segment, the rest is the file.
 * A `#Heading` / `#^block` after the path and a `paneType` in the query carry over.
 */
function shorthandQuery(url: URL): string | null {
  let segments: string[]
  let anchor = ''
  try {
    segments = url.pathname.split('/').filter((s) => s !== '').map(decodeURIComponent)
    if (url.hash.length > 1) anchor = `#${decodeURIComponent(url.hash.slice(1))}`
  } catch {
    return null
  }
  const [vault, ...rest] = segments
  if (vault === undefined) return null
  const query = new URLSearchParams({ vault })
  if (rest.length > 0) query.set('file', withNoteExtension(`${rest.join('/')}${anchor}`))
  const pane = new URLSearchParams(url.search).get('paneType')
  if (pane !== null) query.set('paneType', pane)
  return `?${query.toString()}`
}

/**
 * @returns The route for the link, or `null` when it is not a usable `obsidian://` link.
 *   shortcut: the form `obsidian:///absolute/path` and the parameter `path` mean a file-system
 *   path, which a browser cannot open; both are refused.
 */
export function parseObsidianUri(href: string): ObsidianRoute | null {
  let url: URL
  try {
    url = new URL(href.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'obsidian:') return null
  // `obsidian:` is not a special scheme, so the host keeps its case: `obsidian://Open` is still a deep link.
  const action = url.hostname
  if (action.toLowerCase() === 'vault') {
    const search = shorthandQuery(url)
    const target = search === null ? null : parseDeepLink(search)
    return target ? { kind: 'open', target, path: `${DEEP_LINK_PATH}${search}` } : null
  }
  if (url.pathname !== '' && url.pathname !== '/') return null
  if (action.toLowerCase() === 'open') {
    const query = new URLSearchParams(url.search)
    if (query.has('path')) return null
    const file = query.get('file')
    const named = file !== null && file !== '' ? withNoteExtension(file) : null
    // Rebuilt only when the extension was added, so every other link keeps its own encoding.
    let search = url.search
    if (file !== null && named !== null && named !== file) {
      query.set('file', named)
      search = `?${query.toString()}`
    }
    const target = parseDeepLink(search)
    return target ? { kind: 'open', target, path: `${DEEP_LINK_PATH}${search}` } : null
  }
  const query = new URLSearchParams(url.search)
  query.delete('action')
  const rest = query.toString() // not `query.size`: that needs Safari 17 / Chrome 113
  const search = `action=${encodeURIComponent(action)}${rest ? `&${rest}` : ''}`
  const request = parseProtocolAction(search)
  return request ? { kind: 'action', request, path: `${PROTOCOL_ACTION_PATH}?${search}` } : null
}

/** @returns The same-origin path for the link, or `null` when it is not a usable `obsidian://` link. */
export function obsidianUriToAppPath(href: string): string | null {
  return parseObsidianUri(href)?.path ?? null
}
