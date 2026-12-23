/**
 * Bridge for "Reveal in property list" (Obsidian 1.16): jumps from a property in a note
 * to its row in the "All properties" view. The view mounts only while it is the active
 * view of its panel, so a plain event right after switching the panel would be missed —
 * the request is kept at module level until the view picks it up, like `revealFileBridge`.
 */

let pendingKey: string | null = null

/**
 * Asks the app to open the "All properties" view and show `key` there.
 * `CommandPaletteContainer` opens the view (it holds the command registry);
 * an already mounted view reacts to the event directly.
 *
 * @param key - Property key to reveal
 */
export function revealPropertyInList(key: string): void {
  pendingKey = key
  window.dispatchEvent(new CustomEvent('slatebase:reveal-property', { detail: key }))
}

/** The key waiting to be revealed, if any; reading clears it. */
export function consumePendingPropertyReveal(): string | null {
  const key = pendingKey
  pendingKey = null
  return key
}
