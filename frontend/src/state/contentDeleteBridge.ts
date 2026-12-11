/**
 * Announces that a file or folder is about to be deleted, so that whoever still
 * holds it open can stop writing to it. Without this, a plugin view that saves
 * on close would recreate the file right after the delete.
 *
 * `ApiClient.deleteContent` is the single announcer: every delete goes through it.
 *
 * @module contentDeleteBridge
 */

/** Reacts to a delete; returns an undo that runs if the delete fails. */
export type ContentDeleteListener = (vaultId: string, path: string) => () => void

const listeners = new Set<ContentDeleteListener>()

/** Subscribe to upcoming deletes. Returns an unsubscribe function. */
export function onContentDelete(listener: ContentDeleteListener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Announce a delete before it is sent. Call the result if the delete fails. */
export function announceContentDelete(vaultId: string, path: string): () => void {
  const undos = [...listeners].map((listener) => listener(vaultId, path))
  return () => { for (const undo of undos) undo() }
}
