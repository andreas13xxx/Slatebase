/**
 * Maps an `obsidian://` link (for example one inside a diagram) to the Slatebase route that
 * handles it: `obsidian://open?…` becomes a deep link (`/open?…`), any other action becomes a
 * protocol action (`/obsidian?action=…`), which only runs a plugin handler after the user confirms.
 *
 * @module deep-link/obsidianUri
 */

import { DEEP_LINK_PATH, parseDeepLink } from './deepLink'
import { PROTOCOL_ACTION_PATH, parseProtocolAction } from './protocolAction'

/**
 * @returns The same-origin path for the link, or `null` when it is not a usable `obsidian://` link.
 *   shortcut: the path form `obsidian://vault/<name>/<path>` is not mapped; add it when a user needs it.
 */
export function obsidianUriToAppPath(href: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.protocol !== 'obsidian:' || (url.pathname !== '' && url.pathname !== '/')) return null
  const action = url.hostname
  // `obsidian:` is not a special scheme, so the host keeps its case: `obsidian://Open` is still a deep link.
  if (action.toLowerCase() === 'open') {
    return parseDeepLink(url.search) ? `${DEEP_LINK_PATH}${url.search}` : null
  }
  const query = new URLSearchParams(url.search)
  query.delete('action')
  const rest = query.toString() // not `query.size`: that needs Safari 17 / Chrome 113
  const search = `action=${encodeURIComponent(action)}${rest ? `&${rest}` : ''}`
  return parseProtocolAction(search) ? `${PROTOCOL_ACTION_PATH}?${search}` : null
}
