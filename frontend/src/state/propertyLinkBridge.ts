/**
 * Module-level bridge for "open the note a property link points at".
 *
 * A property value such as `"[[HOME|home]]"` is drawn as a link inside the properties box. That box is
 * mounted in several places (Live Preview widget, reading view, hover preview) that have no access to
 * the tab host, so a click is announced here and `TabContent` opens the note.
 *
 * @module state/propertyLinkBridge
 */

export interface PropertyLinkRequest {
  /** Link target as written between the brackets, without the alias. */
  target: string
}

const listeners = new Set<(request: PropertyLinkRequest) => void>()

/** Asks the tab host to open the note a property link points at. */
export function requestPropertyLinkOpen(request: PropertyLinkRequest): void {
  for (const listener of [...listeners]) listener(request)
}

/** Subscribes to link clicks in property values; returns the unsubscribe function. */
export function onPropertyLinkOpen(listener: (request: PropertyLinkRequest) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
