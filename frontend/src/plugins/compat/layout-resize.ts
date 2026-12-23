const lastSizes = new WeakMap<HTMLElement, string>()

/**
 * Tells plugin views that their host changed size.
 *
 * Obsidian fires a `resize` event on the window whenever the layout changes, and plugin
 * views (e.g. a mind-map viewer that fits itself to its canvas) listen for it. A plugin
 * mounts its view while the host may still have no size, so without this signal it
 * measures 0 and picks its smallest zoom. The observer sends one coalesced `resize`
 * per real size change of `el`. The last size is remembered per element, so a host that is
 * re-observed with an unchanged size (a React ref callback that re-runs on every render)
 * does not fire again.
 *
 * @param el - The element a plugin renders into
 * @returns A function that stops observing
 */
export function observeHostResize(el: HTMLElement): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {}
  let frame = 0
  const observer = new ResizeObserver((entries) => {
    const rect = entries[entries.length - 1]?.contentRect
    if (rect) {
      const size = `${Math.round(rect.width)}x${Math.round(rect.height)}`
      if (lastSizes.get(el) === size) return
      lastSizes.set(el, size)
    }
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      window.dispatchEvent(new Event('resize'))
    })
  })
  observer.observe(el)
  return () => {
    observer.disconnect()
    if (frame) cancelAnimationFrame(frame)
  }
}
