import { installCollector, type CollectorHandle } from './collector'
import { createNoiseEnv, browserFamily, currentPage } from './env'
import { getNoiseStats } from './noise-rules'
import { ReportQueue } from './queue'
import { startTransport, type SendBatch } from './transport'

/** Name on `window` under which the noise statistics can be read in the console. */
const STATS_KEY = '__slatebaseErrorReportStats'

declare global {
  interface Window {
    __slatebaseErrorReportStats?: () => Record<string, number>
  }
}

let active: { collector: CollectorHandle; stop: () => void } | null = null

/**
 * Starts collecting and sending errors and warnings. Calling it again while running does nothing.
 * Returns a function that stops everything and restores the console.
 */
export function startErrorReporting(send: SendBatch): () => void {
  if (active !== null) return active.stop
  const queue = new ReportQueue({ page: currentPage, now: () => Date.now() })
  const collector = installCollector({ queue, env: createNoiseEnv() })
  const transport = startTransport({
    queue,
    send,
    session: crypto.randomUUID(),
    version: import.meta.env.VITE_APP_VERSION ?? 'development',
    browser: browserFamily(navigator.userAgent),
  })
  window[STATS_KEY] = getNoiseStats

  const stop = (): void => {
    transport.stop()
    collector.uninstall()
    delete window[STATS_KEY]
    active = null
  }
  active = { collector, stop }
  return stop
}

/** Reports an error caught by a React error boundary. A no-op while reporting is off. */
export function reportBoundaryError(error: Error, componentStack?: string | null): void {
  active?.collector.report({
    kind: 'boundary',
    message: `${error.name}: ${error.message}`,
    stack: error.stack ?? componentStack ?? undefined,
  })
}
