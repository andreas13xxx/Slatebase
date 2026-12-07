/**
 * highlight.js lazy-loader, same shape as `katex-loader.ts`.
 *
 * highlight.js with all its languages is about 900 KB. Importing it statically
 * put it into the startup download for every page, although only the reading
 * view needs it, and only for a note with a code block. The library is now
 * loaded on the first code block and cached for the session; until it arrives
 * the block renders as plain monospace and re-renders highlighted once it has.
 */

import { useEffect, useSyncExternalStore } from 'react'
import type { HLJSApi } from 'highlight.js'

let loaded: HLJSApi | null = null
let loadPromise: Promise<HLJSApi | null> | null = null
const listeners = new Set<() => void>()

/**
 * Loads highlight.js once and caches it. Resolves to null if the chunk cannot
 * be loaded (offline after a deploy); code blocks then stay plain, and the
 * next code block that mounts tries again.
 */
export function loadHighlighter(): Promise<HLJSApi | null> {
  loadPromise ??= import('highlight.js')
    .then((mod) => {
      loaded = (mod.default ?? mod) as HLJSApi
      for (const listener of listeners) listener()
      return loaded
    })
    .catch(() => {
      loadPromise = null
      return null
    })
  return loadPromise
}

/** The loaded library, or null while it is still loading (or failed to load). */
export function getLoadedHighlighter(): HLJSApi | null {
  return loaded
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Returns highlight.js once it is loaded and null before, starting the load on
 * first use. The calling component re-renders when the library arrives.
 */
export function useHighlighter(): HLJSApi | null {
  const hljs = useSyncExternalStore(subscribe, getLoadedHighlighter, getLoadedHighlighter)
  useEffect(() => {
    if (!hljs) void loadHighlighter()
  }, [hljs])
  return hljs
}
