import { isServerRestarting } from './serverState'
import { scrubUrl } from './scrub'
import type { NoiseEnv } from './types'

/** Reads the facts the noise rules need from the browser. */
export function createNoiseEnv(): NoiseEnv {
  return {
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    serverRestarting: isServerRestarting,
  }
}

/** `Firefox 140`, `Edge 126`, `Chrome 126`, `Safari 17`, or `Other`. Version is the major number only. */
export function browserFamily(userAgent: string): string {
  const pick = (re: RegExp, name: string): string | null => {
    const major = re.exec(userAgent)?.[1]
    return major === undefined ? null : `${name} ${major}`
  }
  return (
    pick(/Firefox\/(\d+)/, 'Firefox') ??
    pick(/Edg\/(\d+)/, 'Edge') ??
    pick(/(?:Chrome|CriOS)\/(\d+)/, 'Chrome') ??
    pick(/Version\/(\d+).*Safari/, 'Safari') ??
    'Other'
  )
}

/** Current page path without query, fragment or note names. */
export function currentPage(): string {
  return scrubUrl(window.location.pathname)
}
