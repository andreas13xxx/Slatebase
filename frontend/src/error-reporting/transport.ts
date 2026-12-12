import type { ReportQueue } from './queue'
import type { ErrorReportBatch } from './types'

/** How often the queue is checked (10 s). */
export const FLUSH_INTERVAL_MS = 10_000

/** Sends a batch; resolves with the HTTP status, rejects on a network failure. */
export type SendBatch = (batch: ErrorReportBatch, keepalive: boolean) => Promise<number>

/** Everything the transport needs. */
export interface TransportOptions {
  queue: ReportQueue
  send: SendBatch
  /** Random id of this page load. */
  session: string
  version: string
  browser: string
}

/** Handle of a running transport. */
export interface Transport {
  /** Sends what is due now. `keepalive` lets the request outlive the page. */
  flush(keepalive?: boolean): Promise<void>
  /** True once the server said the feature is off (403); nothing is sent after that. */
  isDisabled(): boolean
  stop(): void
}

/**
 * Sends the queue to the server every {@link FLUSH_INTERVAL_MS} and when the page is hidden.
 *
 * It never reports its own failures (not to the console, not to the queue): a report about a
 * failed report would feed itself. A failed send drops the batch, except for 401 (not signed in
 * yet), where the batch is put back.
 */
export function startTransport(options: TransportOptions): Transport {
  const { queue, send, session, version, browser } = options
  let disabled = false
  let sending = false

  const flush = async (keepalive = false): Promise<void> => {
    if (disabled || (sending && !keepalive) || !queue.hasPending()) return
    const { reports, droppedByLimit } = queue.drain()
    if (reports.length === 0 && droppedByLimit === 0) return
    sending = true
    try {
      const status = await send({ session, version, browser, reports, droppedByLimit }, keepalive)
      if (status === 403) disabled = true
      else if (status === 401) queue.requeue(reports)
    } catch {
      // Network failure: the batch is dropped on purpose (see above).
    } finally {
      sending = false
    }
  }

  const timer = setInterval(() => void flush(false), FLUSH_INTERVAL_MS)
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void flush(true)
  }
  const onPageHide = (): void => void flush(true)
  document.addEventListener('visibilitychange', onHide)
  window.addEventListener('pagehide', onPageHide)

  return {
    flush,
    isDisabled: () => disabled,
    stop(): void {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onPageHide)
    },
  }
}
