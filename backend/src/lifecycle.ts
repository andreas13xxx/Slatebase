// Process lifecycle helpers for the composition root (index.ts): shutdown and "run all, fail once".

import type { ILogger } from './logger/index.js'

/**
 * Runs every task even when one of them fails, then rethrows the first failure.
 * Use it where skipping the rest would leave something behind (e.g. revoking both the MCP tokens
 * and the OAuth grants of a user).
 */
export async function settleAll(tasks: ReadonlyArray<() => Promise<unknown>>): Promise<void> {
  const results = await Promise.allSettled(tasks.map((task) => task()))
  const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (failed) throw failed.reason
}

export interface ShutdownStep {
  /** Shown in the log when the step fails. */
  name: string
  /** May be sync or async; a throw or rejection is logged and the next step still runs. */
  run: () => unknown
}

export interface GracefulShutdownDeps {
  steps: readonly ShutdownStep[]
  /** Stops accepting connections; `done` must be called when the last one is closed. */
  closeServer: (done: () => void) => void
  logger: ILogger
  exit: (code: number) => void
  /** Hard limit for the whole shutdown: after it the process exits even with a request still open. */
  forceAfterMs?: number
}

/**
 * Builds the shutdown function for SIGTERM/SIGINT and fatal errors.
 * - A failing step is logged and does not skip the later steps (flushes, `server.close`).
 * - A second call while one is running is ignored, so a fatal error during shutdown cannot run
 *   the steps twice.
 * - An open request or stream can hold `server.close` for ever; a timer (unref'd) ends the process.
 */
export function createGracefulShutdown(deps: GracefulShutdownDeps): (signal: string, exitCode?: number) => Promise<void> {
  const { steps, closeServer, logger, exit, forceAfterMs = 15_000 } = deps
  let running = false
  return async (signal, exitCode = 0) => {
    if (running) {
      logger.warn('Shutdown already in progress; ignoring another request', { signal })
      return
    }
    running = true
    logger.info('Received shutdown signal', { signal })
    setTimeout(() => {
      logger.error('Shutdown did not finish in time; forcing exit', { signal, forceAfterMs })
      exit(1)
    }, forceAfterMs).unref()

    for (const step of steps) {
      try {
        await step.run()
      } catch (error) {
        logger.warn(`Shutdown step "${step.name}" failed`, { error: error instanceof Error ? error.message : String(error) })
      }
    }
    try {
      closeServer(() => {
        logger.info('Server closed')
        exit(exitCode)
      })
    } catch (error) {
      logger.warn('Could not close the server', { error: error instanceof Error ? error.message : String(error) })
      exit(exitCode)
    }
  }
}
