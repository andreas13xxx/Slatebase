/**
 * Obsidian's delegated event API: `node.on(type, selector, listener, options)` and the matching
 * `node.off(...)`. Obsidian defines it on `Node` (so `document.on(...)` works too); plugins such as
 * Tag Wrangler register their listeners on `document`.
 */

interface DelegatedEntry {
  type: string
  selector: string | null
  listener: unknown
  capture: boolean
  wrapper: EventListener
  options: boolean | AddEventListenerOptions | undefined
}

const registry = new WeakMap<object, DelegatedEntry[]>()

function isCapture(options: boolean | AddEventListenerOptions | undefined): boolean {
  return typeof options === 'boolean' ? options : options?.capture === true
}

/**
 * Obsidian overloads: `(type, selector, listener, options?)` and `(type, listener, options?)`.
 * Returns null (with a visible warning) when no listener function can be found.
 */
function parseArgs(args: unknown[]): {
  selector: string | null
  listener: (this: unknown, ev: Event, delegateTarget: Node) => unknown
  options: boolean | AddEventListenerOptions | undefined
} | null {
  const [selectorOrListener, listenerOrOptions, maybeOptions] = args
  if (typeof selectorOrListener === 'function') {
    return {
      selector: null,
      listener: selectorOrListener as never,
      options: listenerOrOptions as boolean | AddEventListenerOptions | undefined,
    }
  }
  if (typeof selectorOrListener === 'string' && typeof listenerOrOptions === 'function') {
    return {
      selector: selectorOrListener,
      listener: listenerOrOptions as never,
      options: maybeOptions as boolean | AddEventListenerOptions | undefined,
    }
  }
  console.warn('[PluginCompat] Node.on()/off() called without a listener function; ignored', args)
  return null
}

/**
 * Installs `on`/`off` on `Node.prototype` unless already present. Delegated listeners fire for the
 * closest ancestor of the event target matching the selector (inside the node), with
 * `this` and the second argument set to that element, as in Obsidian.
 */
export function installDelegatedEvents(): void {
  if (!Object.hasOwn(Node.prototype, 'on')) {
    Object.defineProperty(Node.prototype, 'on', {
      value: function (this: Node, type: string, ...rest: unknown[]) {
        const parsed = parseArgs(rest)
        if (!parsed) return
        const { selector, listener, options } = parsed
        const wrapper: EventListener = (evt) => {
          if (selector === null) {
            listener.call(this, evt, this)
            return
          }
          const origin = evt.target instanceof Element ? evt.target : (evt.target as Node | null)?.parentElement
          const match = origin?.closest(selector)
          if (match && this.contains(match)) listener.call(match, evt, match)
        }
        const list = registry.get(this) ?? []
        list.push({ type, selector, listener, capture: isCapture(options), wrapper, options })
        registry.set(this, list)
        this.addEventListener(type, wrapper, options)
      },
      writable: true,
      configurable: true,
    })
  }
  if (!Object.hasOwn(Node.prototype, 'off')) {
    Object.defineProperty(Node.prototype, 'off', {
      value: function (this: Node, type: string, ...rest: unknown[]) {
        const parsed = parseArgs(rest)
        if (!parsed) return
        const list = registry.get(this)
        if (!list) return
        const capture = isCapture(parsed.options)
        const index = list.findIndex(
          (e) => e.type === type && e.selector === parsed.selector && e.listener === parsed.listener && e.capture === capture,
        )
        const entry = list[index]
        if (!entry) return
        list.splice(index, 1)
        this.removeEventListener(type, entry.wrapper, entry.options)
      },
      writable: true,
      configurable: true,
    })
  }
}
