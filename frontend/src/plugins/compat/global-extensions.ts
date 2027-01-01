/**
 * Global Prototype Extensions — Obsidian-compatible global patches.
 *
 * Obsidian patches Array, String, Math, Object, Element, HTMLElement, and Node
 * prototypes with utility methods that many plugins use directly.
 *
 * This file MUST be imported synchronously before any plugin bundles evaluate.
 * It is imported by setting-tab.ts as a side-effect.
 *
 * Methods added:
 * - Array: first, last, contains, remove, shuffle, unique, findLastIndex
 * - String: contains
 * - Math: clamp, square
 * - Object: isEmpty, each
 * - Element: find, findAll, findAllSelf, matchParent, getCssPropertyValue, isActiveElement
 * - HTMLElement (SVGElement too, except isShown): isShown, show, hide, toggle, toggleVisibility, trigger
 * - Node, Event: instanceOf (Node also: insertAfter, indexOf, setChildrenInPlace)
 * - Global: createSvg, fish, fishAll, isBoolean, ready, ajax, ajaxPromise
 * - String: format; Node: createSvg
 *
 * @module global-extensions
 */

// ─── Array Extensions ────────────────────────────────────────────────────────

if (!('first' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'first', {
    value: function <T>(this: T[]): T | undefined {
      return this[0]
    },
    writable: true,
    configurable: true,
  })
}

if (!('last' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'last', {
    value: function <T>(this: T[]): T | undefined {
      return this[this.length - 1]
    },
    writable: true,
    configurable: true,
  })
}

if (!('contains' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'contains', {
    value: function <T>(this: T[], target: T): boolean {
      return this.indexOf(target) !== -1
    },
    writable: true,
    configurable: true,
  })
}

if (!('remove' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'remove', {
    value: function <T>(this: T[], target: T): void {
      const idx = this.indexOf(target)
      if (idx !== -1) this.splice(idx, 1)
    },
    writable: true,
    configurable: true,
  })
}

if (!('shuffle' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'shuffle', {
    value: function <T>(this: T[]): T[] {
      for (let i = this.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        const temp = this[i]
        this[i] = this[j]!
        this[j] = temp!
      }
      return this
    },
    writable: true,
    configurable: true,
  })
}

if (!('unique' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'unique', {
    value: function <T>(this: T[]): T[] {
      return [...new Set(this)]
    },
    writable: true,
    configurable: true,
  })
}

// findLastIndex is native in modern JS but some environments may not have it
if (!('findLastIndex' in Array.prototype)) {
  Object.defineProperty(Array.prototype, 'findLastIndex', {
    value: function <T>(this: T[], predicate: (value: T) => boolean): number {
      for (let i = this.length - 1; i >= 0; i--) {
        if (predicate(this[i]!)) return i
      }
      return -1
    },
    writable: true,
    configurable: true,
  })
}

// ─── String Extensions ───────────────────────────────────────────────────────

if (!('contains' in String.prototype)) {
  Object.defineProperty(String.prototype, 'contains', {
    value: function (this: string, target: string): boolean {
      return this.indexOf(target) !== -1
    },
    writable: true,
    configurable: true,
  })
}

// ─── Math Extensions ─────────────────────────────────────────────────────────

if (!('clamp' in Math)) {
  Object.defineProperty(Math, 'clamp', {
    value: function (value: number, min: number, max: number): number {
      return Math.min(Math.max(value, min), max)
    },
    writable: true,
    configurable: true,
  })
}

if (!('square' in Math)) {
  Object.defineProperty(Math, 'square', {
    value: function (value: number): number {
      return value * value
    },
    writable: true,
    configurable: true,
  })
}

// ─── Object Extensions ───────────────────────────────────────────────────────

// Checked through a loose view of `Object`: with the official `obsidian` typings in the program these two
// are declared on `ObjectConstructor`, and `'x' in Object` would narrow it to `never`.
const objectConstructor = Object as unknown as Record<string, unknown>

if (!('isEmpty' in objectConstructor)) {
  Object.defineProperty(Object, 'isEmpty', {
    value: function (object: Record<string, unknown>): boolean {
      for (const _key in object) return false
      return true
    },
    writable: true,
    configurable: true,
  })
}

if (!('each' in objectConstructor)) {
  Object.defineProperty(Object, 'each', {
    value: function <T>(
      object: { [key: string]: T },
      callback: (value: T, key?: string) => boolean | void,
      context?: unknown,
    ): boolean {
      for (const key in object) {
        if (Object.prototype.hasOwnProperty.call(object, key)) {
          if (callback.call(context, object[key]!, key) === false) return false
        }
      }
      return true
    },
    writable: true,
    configurable: true,
  })
}

// ─── Element Extensions ──────────────────────────────────────────────────────

if (!('find' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'find', {
    value: function (this: Element, selector: string): Element | null {
      return this.querySelector(selector)
    },
    writable: true,
    configurable: true,
  })
}

if (!('findAll' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'findAll', {
    value: function (this: Element, selector: string): HTMLElement[] {
      return Array.from(this.querySelectorAll(selector)) as HTMLElement[]
    },
    writable: true,
    configurable: true,
  })
}

if (!('findAllSelf' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'findAllSelf', {
    value: function (this: Element, selector: string): HTMLElement[] {
      const result: HTMLElement[] = []
      if (this.matches(selector)) result.push(this as HTMLElement)
      result.push(...(Array.from(this.querySelectorAll(selector)) as HTMLElement[]))
      return result
    },
    writable: true,
    configurable: true,
  })
}

if (!('matchParent' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'matchParent', {
    value: function (this: Element, selector: string, lastParent?: Element): Element | null {
      const limit = lastParent ?? document.body
      let el: Element | null = this.parentElement
      while (el && el !== limit) {
        if (el.matches(selector)) return el
        el = el.parentElement
      }
      return null
    },
    writable: true,
    configurable: true,
  })
}

if (!('getCssPropertyValue' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'getCssPropertyValue', {
    value: function (this: Element, property: string, pseudoElement?: string): string {
      return getComputedStyle(this, pseudoElement ?? null).getPropertyValue(property)
    },
    writable: true,
    configurable: true,
  })
}

if (!('isActiveElement' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'isActiveElement', {
    value: function (this: Element): boolean {
      return document.activeElement === this
    },
    writable: true,
    configurable: true,
  })
}

// ─── HTMLElement Extensions ──────────────────────────────────────────────────

if (!('isShown' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'isShown', {
    value: function (this: HTMLElement): boolean {
      return this.offsetParent !== null || this.getClientRects().length > 0
    },
    writable: true,
    configurable: true,
  })
}

// Obsidian types show/hide/toggle/toggleVisibility/isShown on HTMLElement, but plugins call
// them on whatever element they hold (Iconic: the SVG that setIcon() returns), so they are
// defined on SVGElement too. Both have `style`; a bare Element does not and stays unpatched.
const visibilityMethods: Record<string, (this: HTMLElement | SVGElement, ...args: boolean[]) => unknown> = {
  toggle(show?: boolean) {
    this.style.display = show ? '' : 'none'
  },
  show() {
    this.style.display = ''
  },
  hide() {
    this.style.display = 'none'
  },
  toggleVisibility(visible?: boolean) {
    this.style.display = visible ? '' : 'none'
  },
}
for (const proto of [HTMLElement.prototype, SVGElement.prototype]) {
  for (const [name, fn] of Object.entries(visibilityMethods)) {
    if (!(name in proto)) {
      Object.defineProperty(proto, name, { value: fn, writable: true, configurable: true })
    }
  }
}

if (!('isShown' in SVGElement.prototype)) {
  Object.defineProperty(SVGElement.prototype, 'isShown', {
    value: function (this: SVGElement): boolean {
      return this.getClientRects().length > 0
    },
    writable: true,
    configurable: true,
  })
}

if (!('trigger' in HTMLElement.prototype)) {
  Object.defineProperty(HTMLElement.prototype, 'trigger', {
    value: function (this: HTMLElement, eventType: string): void {
      this.dispatchEvent(new Event(eventType, { bubbles: true }))
    },
    writable: true,
    configurable: true,
  })
}

// ─── Node Extensions ─────────────────────────────────────────────────────────

if (!('insertAfter' in Node.prototype)) {
  Object.defineProperty(Node.prototype, 'insertAfter', {
    value: function <T extends Node>(this: Node, node: T, child: Node | null): T {
      if (child === null) {
        this.insertBefore(node, this.firstChild)
      } else {
        this.insertBefore(node, child.nextSibling)
      }
      return node
    },
    writable: true,
    configurable: true,
  })
}

if (!('indexOf' in Node.prototype)) {
  Object.defineProperty(Node.prototype, 'indexOf', {
    value: function (this: Node, other: Node): number {
      const children = this.childNodes
      for (let i = 0; i < children.length; i++) {
        if (children[i] === other) return i
      }
      return -1
    },
    writable: true,
    configurable: true,
  })
}

if (!('setChildrenInPlace' in Node.prototype)) {
  Object.defineProperty(Node.prototype, 'setChildrenInPlace', {
    // Keeps children that are already at the right position untouched (no detach/re-attach), so focus,
    // scroll position and plugin-held state of unchanged children survive — as documented for Obsidian.
    value: function (this: Node, children: Node[]): void {
      children.forEach((child, i) => {
        const current = this.childNodes[i]
        if (current !== child) this.insertBefore(child, current ?? null)
      })
      while (this.childNodes.length > children.length) this.removeChild(this.lastChild!)
    },
    writable: true,
    configurable: true,
  })
}

/**
 * Obsidian's popout-window-safe `instanceof` (`node.instanceOf(HTMLElement)`,
 * also on events). Slatebase has a single window, so a plain `instanceof`
 * is correct; the prototype-name walk covers objects from another realm.
 */
function instanceOfImpl(this: object, type: unknown): boolean {
  // Arrow functions have no `prototype`, and `instanceof` would throw on them.
  if (typeof type !== 'function') return false
  const ctor = type as { name?: string; prototype?: unknown }
  if (typeof ctor.prototype !== 'object' || ctor.prototype === null) return false
  if (this instanceof (type as new () => unknown)) return true
  for (let p: object | null = Object.getPrototypeOf(this); p; p = Object.getPrototypeOf(p)) {
    if (p.constructor?.name === ctor.name) return true
  }
  return false
}

for (const proto of [Node.prototype, Event.prototype]) {
  if (!('instanceOf' in proto)) {
    Object.defineProperty(proto, 'instanceOf', {
      value: instanceOfImpl,
      writable: true,
      configurable: true,
    })
  }
}

// ─── DocumentFragment Extensions ─────────────────────────────────────────────

if (!('find' in DocumentFragment.prototype)) {
  Object.defineProperty(DocumentFragment.prototype, 'find', {
    value: function (this: DocumentFragment, selector: string): HTMLElement | null {
      return this.querySelector(selector) as HTMLElement | null
    },
    writable: true,
    configurable: true,
  })
}

if (!('findAll' in DocumentFragment.prototype)) {
  Object.defineProperty(DocumentFragment.prototype, 'findAll', {
    value: function (this: DocumentFragment, selector: string): HTMLElement[] {
      return Array.from(this.querySelectorAll(selector)) as HTMLElement[]
    },
    writable: true,
    configurable: true,
  })
}

// ─── Global Functions ────────────────────────────────────────────────────────

const win = window as unknown as Record<string, unknown>

type SvgInfo = {
  cls?: string | string[]
  attr?: Record<string, string | number | boolean | null>
  parent?: Node
  prepend?: boolean
}

/** createSvg — Create an SVG element. A string option is the class, as in Obsidian. */
if (!win['createSvg']) {
  win['createSvg'] = function <K extends keyof SVGElementTagNameMap>(
    tag: K,
    o?: SvgInfo | string,
    callback?: (el: SVGElementTagNameMap[K]) => void,
  ): SVGElementTagNameMap[K] {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    const info: SvgInfo = typeof o === 'string' ? { cls: o } : (o ?? {})
    if (info.cls) {
      el.setAttribute('class', Array.isArray(info.cls) ? info.cls.join(' ') : info.cls)
    }
    if (info.attr) {
      for (const [k, v] of Object.entries(info.attr)) {
        if (v !== null && v !== undefined) el.setAttribute(k, String(v))
      }
    }
    if (info.parent) {
      if (info.prepend) info.parent.insertBefore(el, info.parent.firstChild)
      else info.parent.appendChild(el)
    }
    if (callback) callback(el)
    return el
  }
}

/** node.createSvg — the same, appended to the node (prepended with `prepend`). */
if (!('createSvg' in Node.prototype)) {
  Object.defineProperty(Node.prototype, 'createSvg', {
    value: function (this: Node, tag: keyof SVGElementTagNameMap, o?: SvgInfo | string, callback?: (el: SVGElement) => void) {
      const info: SvgInfo = typeof o === 'string' ? { cls: o } : { ...(o ?? {}) }
      info.parent = this
      return (win['createSvg'] as (t: string, i: SvgInfo, cb?: (el: SVGElement) => void) => SVGElement)(tag, info, callback)
    },
    writable: true,
    configurable: true,
  })
}

/** isBoolean — type guard. */
if (!win['isBoolean']) {
  win['isBoolean'] = (obj: unknown): obj is boolean => typeof obj === 'boolean'
}

/** ready — run `fn` once the DOM is ready, at once if it already is. */
if (!win['ready']) {
  win['ready'] = (fn: () => unknown): void => {
    if (document.readyState !== 'loading') fn()
    else document.addEventListener('DOMContentLoaded', () => void fn(), { once: true })
  }
}

interface AjaxInfo {
  method?: 'GET' | 'POST'
  url: string
  success?: (response: unknown, req: XMLHttpRequest) => unknown
  error?: (error: unknown, req: XMLHttpRequest) => unknown
  data?: object | string | ArrayBuffer
  headers?: Record<string, string>
  withCredentials?: boolean
  req?: XMLHttpRequest
}

/** ajax — XMLHttpRequest wrapper; success for status 200–399, error otherwise. */
if (!win['ajax']) {
  win['ajax'] = (options: AjaxInfo): void => {
    const req = new XMLHttpRequest()
    options.req = req
    const { data } = options
    const isJson = data !== undefined && typeof data === 'object' && !(data instanceof ArrayBuffer)
    req.open(options.method ?? 'GET', options.url, true)
    req.withCredentials = options.withCredentials ?? data !== undefined
    for (const [k, v] of Object.entries(options.headers ?? {})) req.setRequestHeader(k, v)
    if (isJson && !(options.headers && Object.keys(options.headers).some(k => k.toLowerCase() === 'content-type'))) {
      req.setRequestHeader('Content-Type', 'application/json')
    }
    req.onload = () => {
      if (req.status >= 200 && req.status < 400) options.success?.(req.response, req)
      else options.error?.(req.response, req)
    }
    req.onerror = () => options.error?.(req.response, req)
    req.send(isJson ? JSON.stringify(data) : (data as string | ArrayBuffer | undefined))
  }
}

/** ajaxPromise — promise form of ajax; rejects with the XMLHttpRequest. */
if (!win['ajaxPromise']) {
  win['ajaxPromise'] = (options: AjaxInfo): Promise<unknown> =>
    new Promise((resolve, reject) => {
      ;(win['ajax'] as (o: AjaxInfo) => void)({
        ...options,
        success: response => resolve(response),
        error: (_error, req) => reject(req),
      })
    })
}

// ─── String.format ───────────────────────────────────────────────────────────

/** "{0} and {1}".format(a, b) — replaces `{n}` with the n-th argument, leaves unknown indexes as is. */
if (!('format' in String.prototype)) {
  Object.defineProperty(String.prototype, 'format', {
    value: function (this: string, ...args: string[]): string {
      return this.replace(/\{(\d+)\}/g, (match, i: string) => args[Number(i)] ?? match)
    },
    writable: true,
    configurable: true,
  })
}

/** fish — global querySelector shorthand. */
if (!win['fish']) {
  win['fish'] = function (selector: string): HTMLElement | null {
    return document.querySelector(selector) as HTMLElement | null
  }
}

/** fishAll — global querySelectorAll shorthand. */
if (!win['fishAll']) {
  win['fishAll'] = function (selector: string): HTMLElement[] {
    return Array.from(document.querySelectorAll(selector)) as HTMLElement[]
  }
}

// ─── Number / String static extensions ───────────────────────────────────────

if (!('isString' in String)) {
  Object.defineProperty(String, 'isString', {
    value: function (obj: unknown): obj is string {
      return typeof obj === 'string'
    },
    writable: true,
    configurable: true,
  })
}

if (!('isNumber' in Number)) {
  Object.defineProperty(Number, 'isNumber', {
    value: function (obj: unknown): obj is number {
      return typeof obj === 'number'
    },
    writable: true,
    configurable: true,
  })
}

// ─── Array static extensions ─────────────────────────────────────────────────

if (!('combine' in Array)) {
  Object.defineProperty(Array, 'combine', {
    value: function <T>(arrays: T[][]): T[] {
      return ([] as T[]).concat(...arrays)
    },
    writable: true,
    configurable: true,
  })
}
