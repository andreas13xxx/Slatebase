/**
 * Bases `Value` type hierarchy — functional implementations.
 *
 * Obsidian's Bases query results wrap every cell value in a `Value` object
 * (API since 1.10.0): `StringValue`, `NumberValue`, `BooleanValue`,
 * `DateValue`, `ListValue`, `LinkValue`, … all extend an abstract `Value`
 * with `toString()`, `isTruthy()`, `equals()`, `looseEquals()` and
 * `renderTo(el, ctx)`. A plugin-contributed Bases view receives these objects
 * and renders/compares them itself, so they must actually work rather than be
 * inert stubs.
 *
 * This module owns the concrete classes; `install-globals.ts` assigns them
 * onto `window.obsidian` (same first-writer-wins guard as the rest of the
 * namespace). The `bases-value-factory.ts` wraps raw link-index values into
 * the right subclass. Rendering stays XSS-safe: `HTMLValue.renderTo()` routes
 * through the shared `sanitizeHTMLToDom` sanitizer, and `LinkValue` builds a
 * real anchor element with its text set via `textContent`, never `innerHTML`.
 *
 * @module bases-values
 */

import { addDuration, durationMs, formatFormulaValue, parseDuration } from '@slatebase/shared-contracts'
import { sanitizeHTMLToDom } from './obsidian-api-extensions'

/**
 * Context passed to `renderTo()` — Obsidian's `RenderContext implements
 * HoverParent`. We also carry an optional `onOpenNote` so a `LinkValue` can
 * navigate when the host provides it; real plugins only read `hoverPopover`,
 * so the extra field is additive and harmless.
 */
export interface BasesRenderContext {
  hoverPopover?: unknown
  /** Optional navigation callback the host wires in, so links are clickable. */
  onOpenNote?: (path: string) => void
}

/** Loosely compares two scalars after string coercion (case-insensitive). */
function looseScalarEquals(a: unknown, b: unknown): boolean {
  if (a == null && b == null) return true
  if (a == null || b == null) return false
  return String(a).toLowerCase() === String(b).toLowerCase()
}

/** Abstract base of the whole Value hierarchy. */
export abstract class Value {
  value: unknown
  constructor(value?: unknown) { this.value = value }

  /**
   * The wrapped raw value under the name Obsidian's runtime uses. It is not in
   * the published `obsidian.d.ts`, but plugins read it (Bases Charts:
   * `numberValue.data`); without it every value read as missing.
   */
  get data(): unknown { return this.value }
  set data(v: unknown) { this.value = v }

  toString(): string { return this.value == null ? '' : String(this.value) }
  isTruthy(): boolean { return !!this.value }
  equals(other: unknown): boolean {
    return other instanceof Value && Object.is(this.value, other.value)
  }
  looseEquals(other: unknown): boolean {
    if (other instanceof Value) return looseScalarEquals(this.value, other.value)
    return looseScalarEquals(this.value, other)
  }
  renderTo(el: HTMLElement, _ctx?: BasesRenderContext): void {
    el.textContent = this.toString()
  }

  static type = 'value'
  static equals(a: unknown, b: unknown): boolean {
    if (a instanceof Value) return a.equals(b)
    return Object.is(a, b)
  }
  static looseEquals(a: unknown, b: unknown): boolean {
    if (a instanceof Value) return a.looseEquals(b)
    return looseScalarEquals(a, b)
  }
}

/** A value that is never null (base of all concrete non-null types). */
export class NotNullValue extends Value {}

/** The singleton null/empty result. `NullValue.value` is the shared instance. */
export class NullValue extends Value {
  constructor() { super(null) }
  toString(): string { return '' }
  isTruthy(): boolean { return false }
  equals(other: unknown): boolean { return other instanceof NullValue }
  looseEquals(other: unknown): boolean {
    if (other instanceof NullValue) return true
    if (other instanceof Value) return other.value == null
    return other == null
  }
  renderTo(el: HTMLElement): void { el.textContent = '' }
  static value: NullValue = new NullValue()
}

/** Scalar wrapper (string/number/boolean). */
export class PrimitiveValue extends NotNullValue {}

/** Boolean value. Renders a checkbox-like glyph. */
export class BooleanValue extends PrimitiveValue {
  // obsidian.d.ts declares `static type` on these classes; each names its own type.
  static type = 'boolean'
  isTruthy(): boolean { return this.value === true }
  toString(): string { return this.value === true ? 'true' : 'false' }
  renderTo(el: HTMLElement): void { el.textContent = this.value === true ? '✓' : '✗' }
}

/** Number value. */
export class NumberValue extends PrimitiveValue {
  static type = 'number'
  isTruthy(): boolean { return typeof this.value === 'number' && this.value !== 0 }
  toString(): string {
    return typeof this.value === 'number' && Number.isFinite(this.value) ? String(this.value) : ''
  }
}

/** String value. */
export class StringValue extends PrimitiveValue {
  static type = 'string'
  isTruthy(): boolean { return typeof this.value === 'string' && this.value.length > 0 }
}

/** HTML-valued cell. Renders through the shared sanitizer — never raw innerHTML. */
export class HTMLValue extends StringValue {
  renderTo(el: HTMLElement, _ctx?: BasesRenderContext): void {
    el.textContent = ''
    el.appendChild(sanitizeHTMLToDom(this.toString()))
  }
}

/** Icon name value. Rendered as plain text (icon resolution is a host concern). */
export class IconValue extends StringValue {}

/** Image URL value. Rendered as an `<img>` with a sanitized src. */
export class ImageValue extends StringValue {
  renderTo(el: HTMLElement): void {
    const src = this.toString()
    if (!isSafeUrl(src)) { el.textContent = src; return }
    el.textContent = ''
    const img = el.ownerDocument.createElement('img')
    img.src = src
    img.alt = ''
    el.appendChild(img)
  }
}

/** Internal wikilink value. Renders a clickable internal link when the host supplies navigation. */
export class LinkValue extends StringValue {
  /** Resolved vault-relative path (set by the factory when known). */
  path?: string
  /** Display text (falls back to the link target). */
  displayText?: string

  toString(): string { return this.displayText ?? String(this.value ?? '') }

  /**
   * Parses `[[Target]]`, `[[Target#Heading|Shown]]` or a Markdown link `[Shown](Target.md)` into a LinkValue.
   * The target is resolved against the vault like a link typed in `sourcePath`; null if `input` is no link.
   */
  static parseFromString(app: unknown, input: string, sourcePath: string): LinkValue | null {
    const text = input.trim()
    let target: string
    let shown: string | undefined
    const wiki = /^\[\[([^\]|]+?)(?:\|([^\]]*))?\]\]$/.exec(text)
    const md = /^\[([^\]]*)\]\(([^)]+)\)$/.exec(text)
    if (wiki) {
      target = wiki[1]!.trim()
      shown = wiki[2]
    } else if (md) {
      target = decodeURI(md[2]!.trim())
      shown = md[1]
    } else {
      return null
    }
    const linkpath = target.split('#')[0]!
    const resolved = (app as { metadataCache?: { getFirstLinkpathDest?: (link: string, from: string) => { path?: string } | null } } | null)
      ?.metadataCache?.getFirstLinkpathDest?.(linkpath, sourcePath)
    const link = new LinkValue(target)
    link.path = resolved?.path ?? linkpath
    if (shown) link.displayText = shown
    return link
  }

  renderTo(el: HTMLElement, ctx?: BasesRenderContext): void {
    el.textContent = ''
    const a = el.ownerDocument.createElement('a')
    a.className = 'internal-link'
    a.textContent = this.toString()
    const target = this.path ?? String(this.value ?? '')
    a.setAttribute('href', '#')
    a.dataset['href'] = target
    const onOpen = ctx?.onOpenNote
    if (onOpen && target) {
      a.addEventListener('click', (e) => { e.preventDefault(); onOpen(target) })
    }
    el.appendChild(a)
  }
}

/** Tag value. */
export class TagValue extends StringValue {
  toString(): string {
    const raw = String(this.value ?? '')
    return raw.startsWith('#') ? raw : `#${raw}`
  }
}

/** External URL value. Renders a safe anchor; blocks javascript: and other schemes. */
export class UrlValue extends StringValue {
  renderTo(el: HTMLElement): void {
    const url = String(this.value ?? '')
    el.textContent = ''
    if (!isSafeUrl(url)) { el.textContent = url; return }
    const a = el.ownerDocument.createElement('a')
    a.href = url
    a.textContent = url
    a.rel = 'noopener noreferrer'
    a.target = '_blank'
    el.appendChild(a)
  }
}

/** Wraps a plain JS value in the matching Value subclass (entries of lists/objects that are not Values yet). */
function wrapPlainValue(raw: unknown): Value {
  if (typeof raw === 'boolean') return new BooleanValue(raw)
  if (typeof raw === 'number') return new NumberValue(raw)
  if (typeof raw === 'string') return new StringValue(raw)
  if (Array.isArray(raw)) return new ListValue(raw)
  if (raw instanceof Date) return new DateValue(raw.toISOString())
  if (raw !== null && typeof raw === 'object') return new ObjectValue(raw)
  return new StringValue(String(raw))
}

/** Date / datetime value. Formats a parsed date; falls back to the raw string. */
export class DateValue extends NotNullValue {
  static type = 'date'
  /** The same moment in time, whatever form it was written in (`2024-01-01` and `2024-01-01T00:00`). */
  equals(other: unknown): boolean {
    if (!(other instanceof DateValue)) return false
    const a = Date.parse(this.toString())
    const b = Date.parse(other.toString())
    return Number.isNaN(a) || Number.isNaN(b) ? this.toString() === other.toString() : a === b
  }
  /**
   * Machine-readable form (`YYYY-MM-DD`, or the ISO date-time as stored).
   * Plugins parse this string (Bases Timeline View, Bases Charts via
   * `new Date(v.toString())`), so it must never be locale-formatted —
   * "3.8.2026" is unparseable. The human-readable form is `renderTo()`.
   */
  toString(): string {
    const raw = String(this.value ?? '').trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return raw
    return d.toISOString()
  }
  renderTo(el: HTMLElement): void {
    const raw = String(this.value ?? '').trim()
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.exec(raw)
    // A bare date is a calendar day: build it in local time so it never shifts a day.
    const d = dateOnly
      ? new Date(Number(raw.slice(0, 4)), Number(raw.slice(5, 7)) - 1, Number(raw.slice(8, 10)))
      : new Date(raw)
    if (Number.isNaN(d.getTime())) { el.textContent = raw; return }
    el.textContent = dateOnly ? d.toLocaleDateString() : d.toLocaleString()
  }
  isTruthy(): boolean { return this.value != null && this.value !== '' }

  /** The same day without a time of day (`YYYY-MM-DD`); an unparseable value stays as it is. */
  dateOnly(): DateValue {
    const raw = String(this.value ?? '').trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return new DateValue(raw)
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return new DateValue(raw)
    const pad = (n: number): string => String(n).padStart(2, '0')
    return new DateValue(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)
  }

  /** Human-readable distance to now ("in 3 days", "yesterday"); the raw text if the date is unparseable. */
  relative(): string {
    const d = parseDateText(String(this.value ?? ''))
    return d ? formatRelative(d) : String(this.value ?? '')
  }

  /** Parses `YYYY-MM-DD` or an ISO date-time; null if it is neither. */
  static parseFromString(input: string): DateValue | null {
    const raw = input.trim()
    return parseDateText(raw) ? new DateValue(raw) : null
  }
}

/** Parses a date or date-time; a bare date is a calendar day in local time. Null if invalid. */
function parseDateText(raw: string): Date | null {
  const text = raw.trim()
  if (text === '') return null
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  const d = dateOnly ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])) : new Date(text)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "in 3 days" / "yesterday" style distance from now. */
function formatRelative(d: Date): string {
  const seconds = Math.round((d.getTime() - Date.now()) / 1000)
  const steps: Array<[Intl.RelativeTimeFormatUnit, number]> = [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]
  const [unit, size] = steps.find(([, size]) => Math.abs(seconds) >= size) ?? ['second', 1]
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(Math.round(seconds / size), unit)
}

/** Relative date: `toString()` stays machine-readable (see DateValue), `renderTo()` reads "in 3 days". */
export class RelativeDateValue extends DateValue {
  renderTo(el: HTMLElement): void {
    el.textContent = this.relative()
  }
}

/** Calendar-month and fixed-time parts of a duration, as the formula engine keeps them. */
export interface DurationParts { months: number; ms: number }

/**
 * Duration value. `value` (and `data`) is the length in milliseconds, which is what plugins
 * do arithmetic with; `parts` keeps the calendar months apart when the source had them.
 */
export class DurationValue extends NotNullValue {
  readonly parts: DurationParts
  constructor(value?: unknown, parts?: DurationParts) {
    super(typeof value === 'number' ? value : 0)
    this.parts = parts ?? { months: 0, ms: typeof value === 'number' ? value : 0 }
  }
  toString(): string { return formatFormulaValue({ kind: 'duration', months: this.parts.months, ms: this.parts.ms }) }
  isTruthy(): boolean { return this.value !== 0 }
  equals(other: unknown): boolean { return other instanceof DurationValue && other.value === this.value }

  /** The length as one millisecond number (a month counts as 30 days, a year as 365). */
  getMilliseconds(): number { return durationMs({ kind: 'duration', months: this.parts.months, ms: this.parts.ms }) }

  /**
   * `value` moved by this duration (whole months by the calendar, the rest as fixed time);
   * `subtract` moves backwards. A date without a time of day stays a date when the result lands on midnight.
   */
  addToDate(value: DateValue, subtract = false): DateValue {
    const raw = String(value.value ?? '').trim()
    const start = parseDateText(raw)
    if (!start) return value
    const moved = addDuration(start, { kind: 'duration', months: this.parts.months, ms: this.parts.ms }, subtract ? -1 : 1)
    const pad = (n: number): string => String(n).padStart(2, '0')
    const isDay = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    if (isDay && moved.getHours() === 0 && moved.getMinutes() === 0 && moved.getSeconds() === 0) {
      return new DateValue(`${moved.getFullYear()}-${pad(moved.getMonth() + 1)}-${pad(moved.getDate())}`)
    }
    return new DateValue(moved.toISOString())
  }

  /** Parses an Obsidian duration text such as `1M`, `2 weeks` or `3d`; null if it is none. */
  static parseFromString(input: string): DurationValue | null {
    const parsed = parseDuration(input)
    return parsed ? new DurationValue(durationMs(parsed), { months: parsed.months, ms: parsed.ms }) : null
  }

  /** A duration of exactly `milliseconds` of fixed time. */
  static fromMilliseconds(milliseconds: number): DurationValue {
    return new DurationValue(milliseconds, { months: 0, ms: milliseconds })
  }
}

/** File reference value: a `TFile`-like (`path`, `basename`) or a plain vault path. */
export class FileValue extends NotNullValue {
  /** Vault-relative path of the referenced file ('' when unknown). */
  get path(): string {
    const v = this.value as { path?: unknown } | string | null | undefined
    const path = typeof v === 'string' ? v : v?.path
    return typeof path === 'string' ? path : ''
  }
  toString(): string { return this.path }
  isTruthy(): boolean { return this.path !== '' }
  equals(other: unknown): boolean { return other instanceof FileValue && other.path === this.path }
  renderTo(el: HTMLElement, ctx?: BasesRenderContext): void {
    el.textContent = ''
    const a = el.ownerDocument.createElement('a')
    a.className = 'internal-link'
    a.textContent = this.path
    a.setAttribute('href', '#')
    a.dataset['href'] = this.path
    const onOpen = ctx?.onOpenNote
    if (onOpen && this.path) a.addEventListener('click', (e) => { e.preventDefault(); onOpen(this.path) })
    el.appendChild(a)
  }
}

/** List/array value. Renders items comma-separated. */
export class ListValue extends NotNullValue {
  constructor(value?: unknown) {
    super(Array.isArray(value) ? value : value == null ? [] : [value])
  }
  private items(): unknown[] { return Array.isArray(this.value) ? this.value : [] }
  toString(): string {
    return this.items().map((v) => (v instanceof Value ? v.toString() : String(v))).join(', ')
  }
  isTruthy(): boolean { return this.items().length > 0 }
  static type = 'list'
  /** Element-wise: two lists are equal when they hold equal entries in the same order. */
  equals(other: unknown): boolean {
    if (!(other instanceof ListValue)) return false
    const a = this.items()
    const b = other.items()
    return a.length === b.length && a.every((item, i) => {
      const o = b[i]
      return item instanceof Value ? item.equals(o) : o instanceof Value ? o.equals(item) : Object.is(item, o)
    })
  }

  /** Whether an entry equals `value` (compared like `Value.equals`, so plain entries match their wrapped form). */
  includes(value: Value): boolean {
    return this.items().some((item) => (item instanceof Value ? item.equals(value) : Object.is(item, value.value)))
  }

  /** Number of entries. */
  length(): number { return this.items().length }

  /** The entry at `index` as a Value; `NullValue` when out of range. */
  get(index: number): Value {
    const items = this.items()
    if (!Number.isInteger(index) || index < 0 || index >= items.length) return NullValue.value
    const item = items[index]
    return item instanceof Value ? item : item == null ? NullValue.value : wrapPlainValue(item)
  }

  /** A new list with the entries of this one followed by those of `other`. */
  concat(other: ListValue): ListValue {
    return new ListValue([...this.items(), ...other.items()])
  }

  renderTo(el: HTMLElement, ctx?: BasesRenderContext): void {
    el.textContent = ''
    const items = this.items()
    items.forEach((item, i) => {
      if (i > 0) el.appendChild(el.ownerDocument.createTextNode(', '))
      if (item instanceof Value) {
        const span = el.ownerDocument.createElement('span')
        item.renderTo(span, ctx)
        el.appendChild(span)
      } else {
        el.appendChild(el.ownerDocument.createTextNode(String(item)))
      }
    })
  }
}

/** Object/record value (a plain record or a `Map`; entries may themselves be `Value`s). */
export class ObjectValue extends NotNullValue {
  static type = 'object'
  private plain(): Record<string, unknown> {
    const v = this.value
    if (v instanceof Map) return Object.fromEntries(v)
    return v !== null && typeof v === 'object' ? v as Record<string, unknown> : {}
  }
  toString(): string {
    try {
      return JSON.stringify(this.plain(), (_k, v: unknown) => (v instanceof Value ? v.toString() : v))
    } catch { return String(this.value) }
  }
  isTruthy(): boolean { return Object.keys(this.plain()).length > 0 }

  /** Whether the object has no entries. */
  isEmpty(): boolean { return Object.keys(this.plain()).length === 0 }

  /** The entry for `key` as a Value; null when the key is absent. */
  get(key: string): Value | null {
    const plain = this.plain()
    if (!Object.prototype.hasOwnProperty.call(plain, key)) return null
    const entry = plain[key]
    return entry instanceof Value ? entry : entry == null ? NullValue.value : wrapPlainValue(entry)
  }

  equals(other: unknown): boolean { return other instanceof ObjectValue && other.toString() === this.toString() }
}

/** Regular-expression value: a `RegExp` or `{ source, flags }`. */
export class RegExpValue extends NotNullValue {
  toString(): string {
    const v = this.value as { source?: unknown; flags?: unknown } | null
    return v && typeof v.source === 'string' ? `/${v.source}/${typeof v.flags === 'string' ? v.flags : ''}` : ''
  }
  isTruthy(): boolean { return this.toString() !== '' }
  equals(other: unknown): boolean { return other instanceof RegExpValue && other.toString() === this.toString() }
}

/**
 * URL-scheme allowlist for anchor/img rendering — the same posture as the rest
 * of the untrusted-content path (http/https/mailto/relative; everything else,
 * incl. `javascript:`, is rejected). Whitespace/control chars are stripped
 * before the scheme check to defeat `java\tscript:` bypasses.
 */
export function isSafeUrl(url: string): boolean {
  // Strip control chars + whitespace before the scheme check — a `java\tscript:`
  // style bypass is exactly what this defends against, so matching control
  // characters here is intentional (see quality.md "Untrusted Content Rendering").
  // eslint-disable-next-line no-control-regex
  const cleaned = url.replace(/[\u0000-\u001f\u007f-\u009f\s]/g, '').toLowerCase()
  if (cleaned === '') return false
  // Protocol-relative (`//host`, `/\host` — browsers treat `\` as `/`) and
  // entity-encoded (`&#106;avascript:`) forms are not plain relative URLs.
  if (/^[/\\]{2}/.test(cleaned) || cleaned.startsWith('&')) return false
  if (cleaned.startsWith('http://') || cleaned.startsWith('https://') || cleaned.startsWith('mailto:')) return true
  // Relative URLs (no scheme) are allowed; anything with a scheme is not.
  return !/^[a-z][a-z0-9+.-]*:/.test(cleaned)
}

/**
 * The full set of Value classes keyed by their Obsidian name, for one-shot
 * assignment onto `window.obsidian`. Named via `name` property so devtools and
 * `instanceof`-adjacent debugging show the real class name.
 */
export const BASES_VALUE_CLASSES: Record<string, unknown> = {
  Value, NotNullValue, NullValue, PrimitiveValue,
  BooleanValue, NumberValue, StringValue,
  HTMLValue, IconValue, ImageValue, LinkValue, TagValue, UrlValue,
  DateValue, RelativeDateValue, DurationValue, FileValue, ListValue, ObjectValue, RegExpValue,
}
