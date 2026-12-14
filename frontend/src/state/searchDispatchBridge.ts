/**
 * Lets code outside the search panel start a search (an `obsidian://search` link) without
 * subscribing `AppContent` to the whole search state: `SearchProvider` parks its `dispatch` here,
 * and a caller reads it when it needs it. The same idea as `revealFileBridge`, for a single value.
 *
 * @module state/searchDispatchBridge
 */
import type { Dispatch } from 'react'
import type { SearchAction } from './searchState'

let current: Dispatch<SearchAction> | null = null

/** Called by `SearchProvider`; `null` when it unmounts. */
export function registerSearchDispatch(dispatch: Dispatch<SearchAction> | null): void {
  current = dispatch
}

/** The dispatch of the mounted `SearchProvider`, or `null` when there is none. */
export function getSearchDispatch(): Dispatch<SearchAction> | null {
  return current
}
