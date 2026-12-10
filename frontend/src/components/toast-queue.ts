/**
 * Ordering rules of the notice queue (Obsidian 1.16: "one at a time in the order they arrive, with
 * the edges of up to two more behind them; persistent notices let others appear first").
 *
 * @module components/toast-queue
 */

/** What the queue needs to know about a notice. */
export interface QueuedToast {
  id: string
  /** Auto-dismiss delay in ms; 0 means the notice stays until it is dismissed (persistent). */
  duration: number
}

/** How many further notices show their edge behind the front one. */
export const MAX_TOAST_EDGES = 2

/**
 * The order in which notices come to the front: timed ones in arrival order, then persistent ones
 * in arrival order. A persistent notice (for example "indexing") therefore only shows while nothing
 * timed is waiting.
 */
export function orderToasts<T extends QueuedToast>(toasts: readonly T[]): T[] {
  return [...toasts.filter((toast) => toast.duration > 0), ...toasts.filter((toast) => toast.duration <= 0)]
}

/** The notice shown in full, and the ones whose edge peeks out behind it. */
export function splitToastStack<T extends QueuedToast>(toasts: readonly T[]): { front: T | null; edges: T[] } {
  const ordered = orderToasts(toasts)
  return { front: ordered[0] ?? null, edges: ordered.slice(1, 1 + MAX_TOAST_EDGES) }
}

/**
 * Drops the oldest waiting timed notices until at most `max` remain. The front notice and persistent
 * notices are never dropped, so the result can stay above `max` when only those are left.
 */
export function trimToastQueue<T extends QueuedToast>(toasts: readonly T[], max: number): T[] {
  const kept = [...toasts]
  while (kept.length > max) {
    const frontId = splitToastStack(kept).front?.id
    const index = kept.findIndex((toast) => toast.id !== frontId && toast.duration > 0)
    if (index < 0) break
    kept.splice(index, 1)
  }
  return kept
}
