import { useEffect } from 'react'
import { startErrorReporting } from '../error-reporting'
import type { SendBatch } from '../error-reporting/transport'

/**
 * Starts the error reporting while the feature is on and a user is signed in, and stops it
 * (restoring the console) when either ends.
 */
export function useErrorReporting(enabled: boolean, send: SendBatch): void {
  useEffect(() => {
    if (!enabled) return undefined
    return startErrorReporting(send)
  }, [enabled, send])
}
