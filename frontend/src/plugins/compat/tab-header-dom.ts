/**
 * Finds the real tab-strip element (`TabBar.tsx`) that belongs to a leaf.
 *
 * Backs `leaf.tabHeaderEl` / `tabHeaderInnerTitleEl` / `tabHeaderInnerIconEl`,
 * which plugins use to decorate a tab (badges, icons, drag handlers). The tab
 * strip is React-rendered, so nothing is cached: every read looks the element
 * up again, and a tab that is not on screen yields a detached placeholder
 * instead of `null` (Obsidian's leaf always has these elements).
 *
 * Tabs carry their file path in `aria-label` (`__view::<type>` for plugin view
 * tabs). When the same path is open in several panes, the active tab wins.
 *
 * @module tab-header-dom
 */

const TAB_SELECTOR = '.tab-bar-tab'

/** Real tab element for a tab path, or `null` when no such tab is mounted. */
export function findTabHeaderEl(tabPath: string | null): HTMLElement | null {
  if (!tabPath || typeof document === 'undefined') return null
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(TAB_SELECTOR))
    .filter((el) => el.getAttribute('aria-label') === tabPath)
  return candidates.find((el) => el.classList.contains('tab-bar-tab--active')) ?? candidates[0] ?? null
}

/** Inner title element of a tab (its label span). */
export function findTabTitleEl(tab: HTMLElement): HTMLElement | null {
  return tab.querySelector<HTMLElement>('.tab-bar-tab-label')
}

/** Inner icon element of a tab. */
export function findTabIconEl(tab: HTMLElement): HTMLElement | null {
  return tab.querySelector<HTMLElement>('.tab-bar-tab-icon')
}

/**
 * The real divider that resizes a pane or split (`WorkspaceItem.resizeHandleEl`), or `null`
 * when the item has none (the only pane of an area, an unmounted pane). Obsidian gives every
 * item in a split a handle; Slatebase draws one between neighbours (`PaneSplitHandle`), so the
 * item's own wrapper cell is followed by its handle, and the last cell is preceded by one.
 */
export function findResizeHandleEl(id: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const escaped = CSS.escape(id)
  const el = document.querySelector<HTMLElement>(`[data-pane-id="${escaped}"], [data-split-id="${escaped}"]`)
  const cell = el?.closest<HTMLElement>('.pane-split-cell')
  if (!cell) return null
  const isHandle = (n: Element | null): n is HTMLElement => !!n && n.classList.contains('pane-split-handle')
  const next = cell.nextElementSibling
  if (isHandle(next)) return next
  const prev = cell.previousElementSibling
  return isHandle(prev) ? prev : null
}
