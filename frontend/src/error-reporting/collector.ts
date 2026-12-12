import { getCurrentPluginId } from '../plugins/compat/plugin-execution-context'
import { findNoiseRule } from './noise-rules'
import type { ReportQueue } from './queue'
import type { NoiseEnv, RawReport, ReportKind } from './types'

/** Messages that start with this tag come from the reporting itself and are never reported. */
export const SELF_TAG = '[ErrorReporting]'

interface CodedError {
  code: string
  message: string
}

function isCodedError(value: unknown): value is CodedError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string' &&
    typeof (value as { message?: unknown }).message === 'string'
  )
}

function describe(arg: unknown): string {
  if (typeof arg === 'string') return arg
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`
  if (isCodedError(arg)) return `${arg.code}: ${arg.message}`
  try {
    return typeof arg === 'object' ? (JSON.stringify(arg) ?? String(arg)).slice(0, 2000) : String(arg)
  } catch {
    return String(arg)
  }
}

/** Builds a report from the arguments of a `console.error`/`console.warn` call. */
export function reportFromConsoleArgs(kind: ReportKind, args: readonly unknown[]): RawReport {
  const error = args.find((a): a is Error => a instanceof Error)
  const coded = args.find(isCodedError)
  return {
    kind,
    message: args.map(describe).join(' '),
    stack: error?.stack,
    code: coded?.code,
    pluginId: getCurrentPluginId() ?? undefined,
  }
}

/** Builds a report from a rejected promise's reason or a thrown value. */
export function reportFromThrown(kind: ReportKind, value: unknown): RawReport {
  return {
    kind,
    message: describe(value),
    stack: value instanceof Error ? value.stack : undefined,
    code: isCodedError(value) ? value.code : undefined,
    pluginId: getCurrentPluginId() ?? undefined,
  }
}

/** Options for {@link installCollector}. */
export interface CollectorOptions {
  queue: ReportQueue
  env: NoiseEnv
}

/** Handle returned by {@link installCollector}. */
export interface CollectorHandle {
  /** Restores the original console functions and removes the listeners. */
  uninstall(): void
  /** Reports a value caught elsewhere (an error boundary). */
  report(raw: RawReport): void
}

/**
 * Hooks `console.error`, `console.warn`, `window` `error` and `unhandledrejection`. The original
 * console functions are still called first, so nothing disappears from the browser console.
 * `console.log/info/debug` are never touched.
 */
export function installCollector(options: CollectorOptions): CollectorHandle {
  const { queue, env } = options
  let inside = false

  const handle = (raw: RawReport): void => {
    if (inside || raw.message.startsWith(SELF_TAG)) return
    inside = true
    try {
      if (findNoiseRule(raw, env) === null) queue.add(raw)
    } catch {
      // The collector must never throw into the caller.
    } finally {
      inside = false
    }
  }

  const originalError = console.error
  const originalWarn = console.warn
  console.error = (...args: unknown[]): void => {
    originalError.apply(console, args)
    handle(reportFromConsoleArgs('error', args))
  }
  console.warn = (...args: unknown[]): void => {
    originalWarn.apply(console, args)
    handle(reportFromConsoleArgs('warn', args))
  }

  const onError = (event: ErrorEvent): void => {
    handle({
      kind: 'error',
      message: event.error instanceof Error ? describe(event.error) : event.message,
      stack: event.error instanceof Error ? event.error.stack : undefined,
      pluginId: getCurrentPluginId() ?? undefined,
    })
  }
  const onRejection = (event: PromiseRejectionEvent): void => {
    handle(reportFromThrown('rejection', event.reason))
  }
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)

  return {
    report: handle,
    uninstall(): void {
      console.error = originalError
      console.warn = originalWarn
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    },
  }
}
