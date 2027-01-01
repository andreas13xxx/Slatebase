/**
 * Obsidian API Extensions — Additional global APIs, DOM utilities, and classes
 * required by popular plugins (Dataview, LiveSync, Templater, Calendar, Excalidraw,
 * Editing Toolbar, Kanban).
 *
 * This file is imported by setting-tab.ts to register everything on window.obsidian.
 * It covers:
 * - Events class (base EventEmitter)
 * - Scope & Keymap (keyboard handling)
 * - DOM globals (createEl, createDiv, createSpan, createFragment)
 * - Utility functions (parseYaml, stringifyYaml, getAllTags, parseLinktext, etc.)
 * - Additional Plugin methods
 * - Extra UI component classes
 * - MarkdownPreviewRenderer
 *
 * Icon management (`addIcon`/`removeIcon`/`getIcon`/`getIconIds`/`setIcon`) is
 * NOT here — it lives in install-globals.ts (backed by lucide-icons.ts), which
 * registers `window.obsidian` before this file's `registerObsidianApiExtensions()`
 * runs. This file used to carry its own second implementation behind the same
 * names, backed by its own separate custom-icon Map; every `if (!obs['x'])`
 * guard below meant it silently never actually ran, since install-globals.ts's
 * version always won the race — a second, inert copy of the icon registry that
 * would only cause confusion (or worse, a live bug) if that registration order
 * ever changed. Removed rather than fixed in place, since a single icon
 * registry is the whole point.
 *
 * @module obsidian-api-extensions
 */

import DOMPurify from 'dompurify';
import { DIAGRAM_LIMITS, DIAGRAM_LINK_SCHEMES } from '../../components/diagram-renderer';
import { parse as parseYamlDoc, stringify as stringifyYamlDoc } from 'yaml';
import { errorOnce } from './log';
import { foldForSearch, foldQuery, mapFoldedMatches } from '../../utils/searchFold';
import type { BlockCache, CachedMetadata, HeadingCache, Pos } from './types';
import { Events } from './events';
import { renderLucideIconInto } from './lucide-icons';
import { getCustomIconSvg, sizeCustomIconSvg } from '../../utils/pluginIcon';
import { getCurrentPluginId } from './plugin-execution-context';
import {
  registerPostProcessor as registerPostProcessorReal,
  registerCodeBlockProcessor as registerCodeBlockProcessorReal,
  hasCodeBlockProcessor,
  unregisterCodeBlockProcessor as unregisterCodeBlockProcessorReal,
} from './code-block-processor-registry';
import { InputSuggestPopover } from './input-suggest-popover';
import { BaseComponent, TextComponent, ValueComponent } from './base-components';

/**
 * The Obsidian API version Slatebase claims to implement.
 *
 * Read by plugins as `apiVersion` and used by `requireApiVersion()`, which must
 * answer against the same number — a `requireApiVersion()` that always says yes
 * sends plugins down code paths using APIs we do not have, and they crash there
 * instead of taking the fallback they already wrote.
 *
 * Raise this only when the corresponding APIs actually exist here.
 *
 * 1.4.14: the `obsidian` npm typings package never published past 1.4.11
 * within the 1.4.x line (no 1.4.12–14 release exists), so "1.4.14" and
 * "1.4.11" are the same documented API surface. That surface is fully
 * implemented here: Debouncer.run() (install-globals.ts debounce()),
 * FileManager.processFrontMatter()'s DataWriteOptions param, Setting.
 * addProgressBar(), AbstractInputSuggest, and the 'file-menu' workspace event.
 *
 * 1.8.7: audited every documented API addition between 1.4.11 and 1.8.7
 * against the official obsidianmd/obsidian-api CHANGELOG.md (the desktop
 * app's own changelog is UI-focused and mostly silent on plugin API surface).
 * Implemented as part of that audit:
 * - 1.5.7: Plugin.onExternalSettingsChange (plugin-settings:change SSE event,
 *   see settings-manager.ts/plugin-context.ts), Vault.getFileByPath/
 *   getFolderByPath, View.scope (view-registry.ts), getFrontMatterInfo,
 *   FileManager.getAvailablePathForAttachment
 * - 1.5.9: SliderComponent.setInstant() (setting-tab.ts)
 * - 1.7.2: Plugin.onUserEnable (plugin-context.ts), Plugin.removeCommand,
 *   SuggestModal.selectActiveSuggestion, Workspace.ensureSideLeaf
 *   (workspace-shim.ts), WorkspaceLeaf.isDeferred/loadIfDeferred
 *   (view-registry.ts — always false/no-op, Slatebase never defers a leaf's
 *   view), prepareFuzzySearch already the only search primitive implemented
 * - 1.8.7 (community-tracked, not in the official changelog):
 *   loadLocalStorage/saveLocalStorage (app-shim.ts), CachedMetadata.
 *   footnoteRefs/referenceLinks (metadata-parser.ts)
 *
 * `Scope`/`Keymap` (this file) went from inert stand-ins to an actually
 * dispatching hotkey stack as a prerequisite for View.scope to mean anything.
 *
 * 1.10.0–1.13.2: the official CHANGELOG.md stopped being updated after 1.7.2
 * (confirmed by fetching obsidianmd/obsidian-api directly — no 1.8+ entries
 * exist), so this pass used the per-symbol `@since X.Y.Z` JSDoc tags in the
 * current `obsidian.d.ts` itself as the primary source. No `@since 1.9.x` tag
 * exists anywhere — the plugin API surface jumped straight from 1.8.7 to
 * 1.10.0. Implemented as part of this audit:
 * - 1.11.0: SettingGroup.addComponent()/Setting.addComponent() (generic
 *   BaseComponent slot; setting-tab.ts)
 * - 1.11.4: SecretComponent (setting-tab.ts), SecretStorage + App.
 *   secretStorage (obsidian-api-extensions.ts/app-shim.ts) — real Obsidian
 *   encrypts this via the OS keychain, this stores it server-side with
 *   AES-256-GCM instead, with localStorage only as a legacy/offline fallback
 * - 1.12.3: Vault.appendBinary()'s DataWriteOptions param (vault-shim.ts) —
 *   accepted, not persisted, same as every other DataWriteOptions call
 * - 1.13.0: ConfirmationModal/ConfirmationButton (install-globals.ts)
 * - 1.13.1: DisplayValueComponent + Setting.addDisplayValue(), SliderComponent
 *   .setDisplayFormat(), SearchComponent-shape .setStatus() on Setting.
 *   addSearch()/SettingGroup.addSearch() (setting-tab.ts); displayValue/status
 *   on declarative-settings SettingDefinitionPage rows
 *   (declarative-settings-renderer.ts)
 * - 1.16.0: Setting.addStepper()/StepperComponent and the `stepper` control type
 *   (setting-tab.ts, declarative-settings-renderer.ts), `Command.aliases` found by
 *   the command palette (command-registry.ts, CommandPalette.tsx), the folder control
 *   offering to create a missing folder (`allowCreate`, declarative-settings-renderer.ts)
 * - Bases plugin API (database/formula-query views, 1.10.0/1.10.2): now
 *   functionally implemented. `Plugin.registerBasesView()` stores the
 *   registration (bases-view-registry.ts), the Value hierarchy has real
 *   toString/isTruthy/equals/renderTo per type (bases-values.ts), and a
 *   plugin-registered view type is mounted and fed real query data via the
 *   existing Bases query route + formula interpreter (bases-query-controller.ts,
 *   BasesPluginViewHost.tsx). `compatibility-analyzer.ts` now classifies a
 *   Bases-only plugin as supported.
 *
 * One area from this range is deliberately typed but NOT functionally
 * implemented — a real, non-crashing no-op, not a silent gap:
 * - Desktop CLI (`registerCliHandler`, 1.12.2): no CLI exists in a web app
 *   for a handler to attach to; the call warns and is a no-op
 *   (install-globals.ts), flagged 'partial' by the analyzer.
 */
export const OBSIDIAN_API_VERSION = '1.16.0';

/**
 * Compare two dotted version strings. Missing components count as 0, so
 * `'1.5'` and `'1.5.0'` are equal, matching how plugins write these checks.
 */
export function compareApiVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff < 0 ? -1 : 1;
  }
  return 0;
}

// ─── Events Class ────────────────────────────────────────────────────────────────

export { Events } from './events';

/** The slice of the API client the vault keychain needs (see `IApiClient`). */
export interface KeychainApiClient {
  listKeychainSecrets(vaultId: string): Promise<string[]>
  getKeychainSecret(vaultId: string, secretId: string): Promise<string | null>
  setKeychainSecret(vaultId: string, secretId: string, value: string): Promise<void>
}

/** Obsidian's secret ID format: lowercase letters and digits, groups separated by single hyphens. */
const KEYCHAIN_SECRET_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

// ─── Reference iteration, Tasks, property ids, App ───────────────────────────────

/**
 * Calls `cb` for each reference until it returns `true`.
 * @returns `true` if `cb` ever returned `true`, `false` otherwise
 */
export function iterateRefs<T>(refs: readonly T[], cb: (ref: T) => boolean | void): boolean {
  for (const ref of refs) {
    if (cb(ref)) return true;
  }
  return false;
}

/**
 * Calls `cb` for each link and embed of `cache` (links first), until it returns `true`.
 * @deprecated in Obsidian; kept because older plugins still call it
 */
export function iterateCacheRefs(
  cache: { links?: readonly unknown[]; embeds?: readonly unknown[] } | null | undefined,
  cb: (ref: never) => boolean | void,
): boolean {
  const call = cb as (ref: unknown) => boolean | void;
  return iterateRefs(cache?.links ?? [], call) || iterateRefs(cache?.embeds ?? [], call);
}

const BASES_PROPERTY_TYPES: ReadonlySet<string> = new Set(['note', 'formula', 'file']);

/**
 * Splits a Bases property ID (`note.price`, `formula.total`, `file.mtime`) into its type and name.
 * Only the first dot separates; the name may contain more (`note.a.b`). An ID without a known
 * type prefix is read as a note property, which is what a bare key in a `.base` file means.
 */
export function parsePropertyId(propertyId: string): { type: 'note' | 'formula' | 'file'; name: string } {
  const dot = propertyId.indexOf('.');
  const prefix = dot === -1 ? '' : propertyId.slice(0, dot);
  if (BASES_PROPERTY_TYPES.has(prefix)) {
    return { type: prefix as 'note' | 'formula' | 'file', name: propertyId.slice(dot + 1) };
  }
  return { type: 'note', name: propertyId };
}

/**
 * Tasks — a collection of promises to wait for (cleanup work before the app goes away).
 * `add()` starts a task immediately; `promise()` resolves once everything added so far has finished.
 */
export class Tasks {
  private pending: Set<Promise<unknown>> = new Set();

  /** Starts `callback` now and tracks the promise it returns. */
  add(callback: () => Promise<unknown>): void {
    this.addPromise(callback());
  }

  /** Tracks an already running promise. A rejection still counts as finished and is logged, never lost. */
  addPromise(promise: Promise<unknown>): void {
    const tracked: Promise<unknown> = promise.catch((err: unknown) => {
      errorOnce('Tasks.rejected', '[Tasks] A task failed:', err);
    }).finally(() => { this.pending.delete(tracked); });
    this.pending.add(tracked);
  }

  /** Whether no task is running. */
  isEmpty(): boolean {
    return this.pending.size === 0;
  }

  /** Resolves when every task added so far (and any added while waiting) has finished. */
  async promise(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.all([...this.pending]);
    }
  }
}

/**
 * Obsidian's `PopoverState` enum. The published `obsidian.d.ts` declares it empty; the values are
 * those of Obsidian 1.15.1's runtime (a numeric enum, so `PopoverState[0] === 'Showing'` works too).
 */
export const PopoverState: Readonly<Record<string | number, string | number>> = Object.freeze({
  Showing: 0, Shown: 1, Hiding: 2, Hidden: 3,
  0: 'Showing', 1: 'Shown', 2: 'Hiding', 3: 'Hidden',
});

/**
 * `App` — exists so `instanceof App` works. Slatebase's app object is the shim built per plugin
 * (and `window.app`), not an instance of this class, so the check is by shape: anything that carries
 * the vault, workspace and metadata cache is an `App`. Constructing one is refused.
 */
export class App {
  constructor() {
    throw new Error('App cannot be constructed: use the `app` object a plugin receives.');
  }

  static [Symbol.hasInstance](value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false;
    const candidate = value as Record<string, unknown>;
    return 'vault' in candidate && 'workspace' in candidate && 'metadataCache' in candidate;
  }
}

/**
 * SecretStorage — Obsidian API since 1.11.4. Stores API keys/tokens outside a
 * plugin's regular `data.json`. Exposed as `app.secretStorage`, and paired
 * with `SecretComponent` (setting-tab.ts) for the settings-UI side.
 *
 * Backed by the vault keychain: named secrets shared by every plugin of the
 * vault, stored server-side and encrypted at rest (never in the vault). The
 * frontend uses a write-through cache: reads are synchronous (from cache),
 * writes update the cache immediately and fire an async PUT. One instance per
 * vault is shared by all plugins (see {@link getVaultSecretStorage}).
 */
export class SecretStorage extends Events {
  private readonly cache: Map<string, string> = new Map()
  private initPromise: Promise<void> | null = null
  private readonly apiClient: KeychainApiClient
  private readonly vaultId: string

  constructor(options: { apiClient: KeychainApiClient; vaultId: string }) {
    super()
    this.apiClient = options.apiClient
    this.vaultId = options.vaultId
  }

  /** Eagerly loads all secrets from the backend into the cache. */
  initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise
    this.initPromise = this.load()
    return this.initPromise
  }

  /** Re-reads every secret from the backend, e.g. after the settings page changed the keychain. */
  async reload(): Promise<void> {
    this.initPromise = this.load()
    return this.initPromise
  }

  private async load(): Promise<void> {
    try {
      const ids = await this.apiClient.listKeychainSecrets(this.vaultId)
      const fresh = new Map<string, string>()
      for (const id of ids) {
        const value = await this.apiClient.getKeychainSecret(this.vaultId, id)
        if (value !== null) fresh.set(id, value)
      }
      // A read-only collaborator may list the IDs but not read the values: degraded mode, the cache stays empty.
      const removed = [...this.cache.keys()].filter((id) => !fresh.has(id))
      this.cache.clear()
      for (const [id, value] of fresh) this.cache.set(id, value)
      for (const id of removed) this.trigger('change', id)
    } catch {
      // Degraded mode: keep whatever is cached; secrets cannot be read or written right now.
    }
  }

  setSecret(id: string, secret: string): void {
    if (!KEYCHAIN_SECRET_ID_PATTERN.test(id)) {
      throw new Error(`Invalid secret ID "${id}": use lowercase letters, digits and single hyphens`)
    }
    const previous = this.cache.get(id)
    this.cache.set(id, secret)
    this.trigger('change', id)
    this.apiClient.setKeychainSecret(this.vaultId, id, secret).catch((error: unknown) => {
      // The server did not take it (read-only vault, limit, network): do not pretend it is stored.
      if (this.cache.get(id) !== secret) return
      if (previous === undefined) this.cache.delete(id)
      else this.cache.set(id, previous)
      this.trigger('change', id)
      console.warn(`[SecretStorage] Could not store secret "${id}":`, error)
    })
  }

  getSecret(id: string): string | null {
    return this.cache.get(id) ?? null
  }

  listSecrets(): string[] {
    return Array.from(this.cache.keys())
  }
}

const vaultSecretStorages = new Map<string, SecretStorage>()

/** The shared SecretStorage of a vault; created and loaded on first use. */
export function getVaultSecretStorage(apiClient: KeychainApiClient, vaultId: string): SecretStorage {
  let storage = vaultSecretStorages.get(vaultId)
  if (!storage) {
    storage = new SecretStorage({ apiClient, vaultId })
    vaultSecretStorages.set(vaultId, storage)
    storage.initialize().catch(() => { /* degraded mode */ })
  }
  return storage
}

/**
 * Forgets every vault's decrypted secrets. Called when the session ends: the cache holds values the
 * server only hands out to users with write access, so it must not outlive the login that loaded it.
 */
export function disconnectVaultSecretStorages(): void {
  vaultSecretStorages.clear()
}

/** Tells running plugins that the keychain of a vault changed outside their own `setSecret()` calls. */
export function reloadVaultSecretStorage(vaultId: string): Promise<void> {
  return vaultSecretStorages.get(vaultId)?.reload() ?? Promise.resolve()
}

// ─── Scope & Keymap ──────────────────────────────────────────────────────────────

/** Whether a registered modifier list matches the modifiers actually held down on a keyboard event. */
function matchesModifiers(modifiers: string[] | null, evt: KeyboardEvent): boolean {
  if (modifiers === null) return true;
  const want = new Set(modifiers);
  // 'Mod' is the cross-platform alias for Ctrl (Win/Linux) / Cmd (Mac) — it consumes
  // whichever one actually fired instead of requiring both 'Ctrl' and 'Meta' to match.
  if (want.has('Mod') && !(evt.ctrlKey || evt.metaKey)) return false;
  const ctrlPressed = evt.ctrlKey && !want.has('Mod');
  const metaPressed = evt.metaKey && !want.has('Mod');
  if (want.has('Ctrl') !== ctrlPressed) return false;
  if (want.has('Meta') !== metaPressed) return false;
  if (want.has('Shift') !== evt.shiftKey) return false;
  if (want.has('Alt') !== evt.altKey) return false;
  return true;
}

/**
 * Scope — Handles keyboard events with registered hotkeys.
 * Used by Modals, suggest popups, and views for keyboard navigation.
 *
 * Plugins register handlers via `register(modifiers, key, callback)` and activate
 * the scope by pushing it onto the keymap stack (`app.keymap.pushScope(this.scope)`,
 * typically in `onOpen()`/paired with `popScope()` in `onClose()`). See
 * {@link dispatchKeydownToScopeStack}, which is what actually calls `handleKey()`.
 */
export class Scope {
  /**
   * The registered handlers. Obsidian keeps them in the same private `keys`
   * array that plugins (Kanban, Various Complements) read, filter and edit
   * directly instead of going through `register()`/`unregister()`, so this is
   * the single store: `register()`, `unregister()` and `handleKey()` all work on
   * it. Kept as a plain, reassignable array; see plugin-loader.ts.
   */
  keys: Array<{ modifiers: string[] | null; key: string | null; func: (...args: unknown[]) => unknown }> = [];

  /** Scope that gets a key no handler here consumed, as in Obsidian. Public like Obsidian's `Scope.parent`; the stack dispatcher walks this chain. */
  readonly parent: Scope | null;

  constructor(parent?: Scope) {
    this.parent = parent ?? null;
  }

  register(modifiers: string[] | null, key: string | null, func: (...args: unknown[]) => unknown): { modifiers: string[] | null; key: string | null; func: (...args: unknown[]) => unknown } {
    const handler = { modifiers, key, func };
    this.keys.push(handler);
    return handler;
  }

  unregister(handler: { modifiers: string[] | null; key: string | null; func: (...args: unknown[]) => unknown }): void {
    const idx = this.keys.indexOf(handler);
    if (idx >= 0) this.keys.splice(idx, 1);
  }

  /**
   * Try every registered handler on THIS scope against a keydown event, most
   * recently registered first. A handler "handles" the event unless it
   * explicitly returns `false`, matching Obsidian's convention — at which
   * point the event is prevented from its default action.
   *
   * This checks only the scope's own handlers; fallthrough to the parent (and
   * across the stack) is driven by {@link dispatchKeydownToScopeStack}, which
   * walks each scope's parent chain exactly once. Having both this method AND
   * the dispatcher recurse into `parent` would consult a shared parent twice
   * for one keydown (see docs/PLUGIN-COMPAT.md).
   */
  handleKey(evt: KeyboardEvent): boolean {
    // Plugins edit `keys` directly, so tolerate a non-array and entries without a callable `func`,
    // and iterate a copy so a handler that unregisters itself cannot shift the indices.
    if (!Array.isArray(this.keys)) return false;
    const snapshot = [...this.keys];
    for (let i = snapshot.length - 1; i >= 0; i--) {
      const h = snapshot[i];
      if (!h || typeof h.func !== 'function') continue;
      if (h.key !== null && h.key.toLowerCase() !== evt.key.toLowerCase()) continue;
      if (!matchesModifiers(h.modifiers, evt)) continue;
      const result = h.func(evt, this);
      if (result !== false) {
        evt.preventDefault();
        return true;
      }
    }
    return false;
  }
}

/**
 * The active scope stack, shared across every `Keymap` instance — matching
 * real Obsidian, where hotkey scoping is global to the window, not per-App.
 */
const scopeStack: Scope[] = [];

/**
 * Dispatch a keydown event through the active scope stack, most recently
 * pushed scope first.
 *
 * Obsidian's model: once a plugin pushes a Scope (typically in a View's
 * `onOpen()`, popped again in `onClose()`), it gets first refusal on every
 * keydown — even ahead of Slatebase's own shortcuts — until popped. The stack
 * starts empty and nothing is pushed onto it unless a plugin explicitly opts
 * in, so this is inert until then.
 *
 * @returns Whether a handler consumed the event (and therefore already called `preventDefault()`).
 */
export function dispatchKeydownToScopeStack(evt: KeyboardEvent): boolean {
  // One traversal only: walk from the top of the stack down, and for each
  // scope follow its parent chain. A scope reachable both as a stack entry
  // and as another entry's parent must be asked exactly once — `visited`
  // enforces that (handleKey itself no longer recurses into parent).
  const visited = new Set<Scope>();
  for (let i = scopeStack.length - 1; i >= 0; i--) {
    let scope: Scope | null = scopeStack[i]!;
    while (scope && !visited.has(scope)) {
      visited.add(scope);
      if (scope.handleKey(evt)) return true;
      scope = scope.parent;
    }
  }
  return false;
}

/**
 * Keymap — Manages keymap lifecycle for different Scopes.
 */
export class Keymap {
  static isModifier(evt: MouseEvent | KeyboardEvent, modifier: string): boolean {
    if (modifier === 'Mod') return evt.metaKey || evt.ctrlKey;
    if (modifier === 'Ctrl') return evt.ctrlKey;
    if (modifier === 'Meta') return evt.metaKey;
    if (modifier === 'Shift') return evt.shiftKey;
    if (modifier === 'Alt') return evt.altKey;
    return false;
  }

  static isModEvent(evt?: MouseEvent | KeyboardEvent | null): string | boolean {
    if (!evt) return false;
    const mod = evt.metaKey || evt.ctrlKey;
    if (mod && evt.altKey && evt.shiftKey) return 'window';
    if (mod && evt.altKey) return 'split';
    if (mod || (evt instanceof MouseEvent && evt.button === 1)) return 'tab';
    return false;
  }

  pushScope(scope: Scope): void {
    scopeStack.push(scope);
  }

  popScope(scope: Scope): void {
    const idx = scopeStack.lastIndexOf(scope);
    if (idx >= 0) scopeStack.splice(idx, 1);
  }
}

// ─── DOM Global Helpers ──────────────────────────────────────────────────────────

/**
 * Obsidian's `text` option and `setText()` both accept `string | DocumentFragment`
 * (used for e.g. fuzzy-match highlighting in suggestion lists). Assigning a
 * DocumentFragment straight to `.textContent` coerces it to the literal string
 * "[object DocumentFragment]" instead of rendering its content.
 */
function applyElementText(el: Element, text: string | DocumentFragment): void {
  if (text instanceof DocumentFragment) {
    el.textContent = '';
    el.appendChild(text);
  } else {
    el.textContent = text;
  }
}

/**
 * Create an HTML element with optional configuration.
 * Obsidian exposes this as a global and on Node.prototype.
 */
export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  o?: { cls?: string | string[]; text?: string | DocumentFragment; attr?: Record<string, string | number | boolean | null>; parent?: Node; href?: string; type?: string; value?: string; placeholder?: string; prepend?: boolean; title?: string } | string,
  callback?: (el: HTMLElementTagNameMap[K]) => void
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (typeof o === 'string') {
    el.className = o;
  } else if (o) {
    if (o.cls) {
      if (Array.isArray(o.cls)) el.className = o.cls.join(' ');
      else el.className = o.cls;
    }
    if (o.text) applyElementText(el, o.text);
    if (o.title) el.title = o.title;
    if (o.attr) {
      for (const [k, v] of Object.entries(o.attr)) {
        if (v !== null && v !== undefined) el.setAttribute(k, String(v));
      }
    }
    if (o.href && 'href' in el) (el as unknown as HTMLAnchorElement).href = o.href;
    if (o.type && 'type' in el) (el as unknown as HTMLInputElement).type = o.type;
    if (o.value && 'value' in el) (el as unknown as HTMLInputElement).value = o.value;
    if (o.placeholder && 'placeholder' in el) (el as unknown as HTMLInputElement).placeholder = o.placeholder;
    if (o.parent) {
      if (o.prepend) o.parent.insertBefore(el, o.parent.firstChild);
      else o.parent.appendChild(el);
    }
  }
  if (callback) callback(el);
  return el;
}

export function createDiv(
  o?: { cls?: string | string[]; text?: string | DocumentFragment; attr?: Record<string, string | number | boolean | null>; parent?: Node } | string,
  callback?: (el: HTMLDivElement) => void
): HTMLDivElement {
  return createEl('div', o, callback);
}

export function createSpan(
  o?: { cls?: string | string[]; text?: string | DocumentFragment; attr?: Record<string, string | number | boolean | null>; parent?: Node } | string,
  callback?: (el: HTMLSpanElement) => void
): HTMLSpanElement {
  return createEl('span', o, callback);
}

export function createFragment(callback?: (el: DocumentFragment) => void): DocumentFragment {
  const frag = document.createDocumentFragment();
  if (callback) callback(frag);
  return frag;
}

// ─── Utility Functions ───────────────────────────────────────────────────────────

/**
 * Parse a YAML string into a JS object.
 *
 * Real Obsidian's `parseYaml()` is a thin wrapper around js-yaml; plugins
 * (Day Planner's clock-in/out, among others) call it directly on frontmatter
 * text and expect full nested object/array support, not just flat scalars.
 *
 * Invalid YAML throws, as it does in Obsidian. Plugins rely on that to fall
 * back to their own parsing: Leaflet's code block repeats `marker:` keys,
 * catches the duplicate-key error and splits the lines itself. Returning `{}`
 * instead lost the block's `id` and failed every multi-marker map.
 */
export function parseYaml(yaml: string): unknown {
  return parseYamlDoc(yaml);
}

/**
 * Stringify a JS object to YAML format.
 *
 * Real Obsidian's `stringifyYaml()` is a thin wrapper around js-yaml. A naive
 * per-key `${value}` serializer stringifies a nested object to the literal
 * text "[object Object]" instead of proper nested YAML — exactly what plugins
 * like Day Planner write into frontmatter for structured data.
 */
export function stringifyYaml(obj: unknown): string {
  // lineWidth 0: no folding of long values, as in Obsidian (see file-manager-shim).
  return stringifyYamlDoc(obj, { lineWidth: 0 });
}

/**
 * Get all tags from a CachedMetadata object.
 */
export function getAllTags(cache: { tags?: Array<{ tag: string }>; frontmatter?: Record<string, unknown> } | null): string[] | null {
  if (!cache) return null;
  const tags: string[] = [];
  if (cache.tags) {
    for (const t of cache.tags) tags.push(t.tag);
  }
  if (cache.frontmatter) {
    const fmTags = cache.frontmatter['tags'] ?? cache.frontmatter['tag'];
    if (Array.isArray(fmTags)) {
      for (const t of fmTags) {
        const s = String(t);
        tags.push(s.startsWith('#') ? s : `#${s}`);
      }
    } else if (typeof fmTags === 'string') {
      for (const t of fmTags.split(/[,\s]+/).filter(Boolean)) {
        tags.push(t.startsWith('#') ? t : `#${t}`);
      }
    }
  }
  return tags.length > 0 ? tags : null;
}

/**
 * Parse linktext into path and subpath components.
 */
export function parseLinktext(linktext: string): { path: string; subpath: string } {
  const hashIdx = linktext.indexOf('#');
  if (hashIdx === -1) return { path: linktext, subpath: '' };
  return { path: linktext.slice(0, hashIdx), subpath: linktext.slice(hashIdx) };
}

/**
 * Get the link path from a linktext (strips subpath).
 */
export function getLinkpath(linktext: string): string {
  return parseLinktext(linktext).path;
}

/**
 * Convert HTML to Markdown (simplified).
 */
export function htmlToMarkdown(html: string | HTMLElement | Document | DocumentFragment): string {
  if (typeof html === 'string') {
    const div = document.createElement('div');
    div.innerHTML = html;
    return div.textContent ?? '';
  }
  return (html as HTMLElement).textContent ?? '';
}

/**
 * Sanitize an HTML string to a DocumentFragment.
 *
 * Uses DOMPurify (an allow-list sanitizer) rather than a hand-rolled deny list:
 * the previous implementation only stripped <script>, on* handlers and a few URL
 * schemes, so `<iframe srcdoc>`, `<object>`/`<embed>`, SVG/MathML script and
 * `style`-based CSS all slipped through into the host realm. This matches real
 * Obsidian, which also sanitizes with DOMPurify.
 */
export function sanitizeHTMLToDom(html: string): DocumentFragment {
  // null (unparseable input, DOMPurify >=3.5.1) becomes an empty fragment.
  return DOMPurify.sanitize(html, { RETURN_DOM_FRAGMENT: true }) ?? document.createDocumentFragment();
}

/**
 * Get frontmatter info from file content.
 */
export function getFrontMatterInfo(content: string): { exists: boolean; frontmatter: string; from: number; to: number; contentStart: number } {
  if (!content.startsWith('---')) {
    return { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
  }
  const endIdx = content.indexOf('\n---', 3);
  if (endIdx === -1) {
    return { exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 };
  }
  const from = 4; // after "---\n"
  const to = endIdx;
  const contentStart = endIdx + 4; // after "\n---"
  return { exists: true, frontmatter: content.slice(from, to), from, to, contentStart };
}

/**
 * Parse a single frontmatter entry by key.
 */
export function parseFrontMatterEntry(frontmatter: Record<string, unknown> | null, key: string | RegExp): unknown {
  if (!frontmatter) return null;
  if (typeof key === 'string') return frontmatter[key] ?? null;
  for (const k of Object.keys(frontmatter)) {
    if (key.test(k)) return frontmatter[k];
  }
  return null;
}

/**
 * Parse a frontmatter string array entry.
 */
export function parseFrontMatterStringArray(frontmatter: Record<string, unknown> | null, key: string | RegExp): string[] | null {
  const value = parseFrontMatterEntry(frontmatter, key);
  if (!value) return null;
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string') return value.split(/[,\s]+/).filter(Boolean);
  return null;
}

/**
 * Construct a fuzzy search callback.
 */
export function prepareFuzzySearch(query: string): (text: string) => { score: number; matches: Array<[number, number]> } | null {
  // Accent-insensitive since Obsidian 1.15: query and text are folded, matches map back to the original text.
  const lower = foldQuery(query);
  return (text: string) => {
    const folded = foldForSearch(text);
    const textLower = folded.text;
    let score = 0;
    let qIdx = 0;
    const matches: Array<[number, number]> = [];
    for (let i = 0; i < textLower.length && qIdx < lower.length; i++) {
      if (textLower[i] === lower[qIdx]) {
        matches.push([i, i + 1]);
        score += 1;
        qIdx++;
      }
    }
    if (qIdx < lower.length) return null;
    return { score: score / text.length, matches: mapFoldedMatches(folded, text, matches) };
  };
}

/**
 * Construct a simple search callback (space-separated words).
 */
export function prepareSimpleSearch(query: string): (text: string) => { score: number; matches: Array<[number, number]> } | null {
  const words = foldQuery(query).split(/\s+/).filter(Boolean);
  return (text: string) => {
    const folded = foldForSearch(text);
    const textLower = folded.text;
    const matches: Array<[number, number]> = [];
    for (const word of words) {
      const idx = textLower.indexOf(word);
      if (idx === -1) return null;
      matches.push([idx, idx + word.length]);
    }
    return { score: matches.length / text.length, matches: mapFoldedMatches(folded, text, matches) };
  };
}

/** A scored match, as returned by the `prepare*Search` callbacks. */
export interface SearchResult {
  score: number;
  matches: Array<[number, number]>;
}

/** A search result paired with the item it came from. */
export interface SearchResultContainer<T = unknown> {
  match: SearchResult;
  item: T;
}

/**
 * Run a one-off fuzzy match of `query` against `text`.
 *
 * The convenience form of {@link prepareFuzzySearch} for callers matching a
 * single string; `prepareFuzzySearch` is the one to use in a loop, since it
 * lowercases the query once instead of per candidate.
 */
export function fuzzySearch(query: string, text: string): SearchResult | null {
  return prepareFuzzySearch(query)(text);
}

/**
 * Sort search results in place, best match first.
 *
 * Obsidian's suggestion lists rely on this rather than each plugin sorting by
 * `.match.score` itself, so the ordering stays consistent across plugins.
 */
export function sortSearchResults(results: SearchResultContainer[]): void {
  results.sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0));
}

/**
 * Render `text` into `el`, wrapping the matched ranges in `<span class="suggestion-highlight">`.
 *
 * Ranges are applied in order and non-overlapping; anything out of order or
 * overlapping is skipped rather than producing scrambled output, since a match
 * list is data from a plugin's own scoring function and need not be well-formed.
 */
export function renderMatches(
  el: HTMLElement,
  text: string,
  matches: Array<[number, number]> | null,
  offset = 0,
): void {
  if (!matches || matches.length === 0) {
    el.appendChild(document.createTextNode(text));
    return;
  }
  let cursor = 0;
  for (const range of matches) {
    const start = (range[0] ?? 0) + offset;
    const end = (range[1] ?? 0) + offset;
    if (start < cursor || end <= start || start > text.length) continue;
    if (start > cursor) el.appendChild(document.createTextNode(text.slice(cursor, start)));
    const highlight = document.createElement('span');
    highlight.className = 'suggestion-highlight';
    highlight.textContent = text.slice(start, end);
    el.appendChild(highlight);
    cursor = end;
  }
  if (cursor < text.length) el.appendChild(document.createTextNode(text.slice(cursor)));
}

/**
 * Render a search result's text into `el` with its matched ranges highlighted.
 *
 * The element is cleared first — Obsidian re-renders suggestion rows in place as
 * the query changes.
 */
export function renderResults(
  el: HTMLElement,
  text: string,
  result: SearchResult | null,
  offset = 0,
): void {
  el.textContent = '';
  renderMatches(el, text, result?.matches ?? null, offset);
}

// ─── Subpath resolution ──────────────────────────────────────────────────────────

/** What a `#heading` or `#^block` subpath resolved to. */
export interface SubpathResult {
  type: 'heading' | 'block';
  /** The matched HeadingCache or BlockCache entry. */
  current?: HeadingCache | BlockCache;
  start: Pos['start'];
  /** Where the addressed section ends; null means "to the end of the file". */
  end: Pos['start'] | null;
}

/**
 * Resolve the `#...` part of a link against a file's cached metadata.
 *
 * `[[Note#Heading]]` and `[[Note#^blockid]]` are how Obsidian addresses part of
 * a file, and plugins that render or transclude link targets call this to turn
 * the fragment into a document range. Heading resolution matches the way
 * Obsidian does: on the heading text with formatting stripped, so `#Über uns`
 * still finds a `## **Über uns**`.
 *
 * @param cache - The file's parsed metadata
 * @param subpath - The fragment, with or without its leading `#`
 * @returns The resolved range, or null if nothing in the file matches
 */
export function resolveSubpath(
  cache: CachedMetadata | null | undefined,
  subpath: string,
): SubpathResult | null {
  if (!cache) return null;
  const fragment = subpath.startsWith('#') ? subpath.slice(1) : subpath;
  if (!fragment) return null;

  if (fragment.startsWith('^')) {
    const block = cache.blocks?.[fragment.slice(1).toLowerCase()];
    if (!block) return null;
    return { type: 'block', current: block, start: block.position.start, end: block.position.end };
  }

  const headings = cache.headings ?? [];
  const wanted = stripHeading(fragment).toLowerCase();
  const index = headings.findIndex((h) => stripHeading(h.heading).toLowerCase() === wanted);
  const heading = headings[index];
  if (!heading) return null;

  // The section runs to the next heading of the same or higher level; a null
  // end means "to the end of the file", which is what Obsidian reports too.
  const next = headings.slice(index + 1).find((h) => h.level <= heading.level);
  return {
    type: 'heading',
    current: heading,
    start: heading.position.start,
    end: next ? next.position.start : null,
  };
}

// ─── Blob / async module loaders ─────────────────────────────────────────────────

/** Read a Blob into an ArrayBuffer. Obsidian's promisified `FileReader` helper. */
export function getBlobArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer();
}

type Pele = typeof import('pele');

/** The Mermaid-like object `loadMermaid()` returns (Obsidian 1.15). */
export interface MermaidCompat {
  initialize(config?: Record<string, unknown>): void;
  render(id: string, text: string, container?: Element): Promise<{ svg: string; diagramType: string; bindFunctions: (element: Element) => void }>;
  parse(text: string, options?: { suppressErrors?: boolean }): Promise<{ diagramType: string; config: Record<string, unknown> } | false>;
  mermaidAPI: {
    getConfig(): Record<string, unknown>;
    setConfig(config: Record<string, unknown>): Record<string, unknown>;
    render(id: string, text: string, container?: Element): ReturnType<MermaidCompat['render']>;
  };
}

/**
 * Wraps Pele in the small Mermaid-like API Obsidian 1.15 hands to plugins: `initialize`, `render`,
 * `parse` and `mermaidAPI.getConfig/setConfig/render`. The config is kept for `getConfig` only;
 * Mermaid options (theme, securityLevel, …) have no effect on Pele. Links are limited to the same
 * schemes as Slatebase's own diagrams and sizes to the same {@link DIAGRAM_LIMITS}; `bindFunctions`
 * is a no-op (Pele has no click callbacks). `render` returns Pele's SVG text WITHOUT DOMPurify:
 * Pele escapes all label text and filters links, the same contract as Mermaid's `strict` mode.
 * Not offered (as in this wrapper's scope): `run`, `init`, `contentLoaded`, `detectType`,
 * `registerExternalDiagrams`; `render` ignores `container`.
 */
export function createMermaidCompat(pele: Pele): MermaidCompat {
  let config: Record<string, unknown> = { startOnLoad: false };
  const api: MermaidCompat = {
    initialize(cfg = {}) {
      config = { ...config, ...cfg };
    },
    async render(id, text) {
      const result = pele.render(text, {
        ...DIAGRAM_LIMITS,
        linkSchemes: [...DIAGRAM_LINK_SCHEMES],
        idPrefix: `${id}-`,
      });
      return { svg: result.svg, diagramType: result.mermaidType, bindFunctions: () => {} };
    },
    async parse(text, options = {}) {
      try {
        return { diagramType: pele.parse(text, DIAGRAM_LIMITS).mermaidType, config: {} };
      } catch (err) {
        if (options.suppressErrors) return false;
        throw err;
      }
    },
    mermaidAPI: {
      getConfig: () => ({ ...config }),
      setConfig: (cfg) => {
        config = { ...config, ...cfg };
        return { ...config };
      },
      render: (id, text, container) => api.render(id, text, container),
    },
  };
  return api;
}

let mermaidCompat: MermaidCompat | null = null;

/**
 * Load the diagram engine (Pele) on first use, as Obsidian 1.15 does: resolves to the Mermaid-like
 * wrapper (also `window.mermaid`) and puts the real Pele module on `window.pele`.
 */
export async function loadMermaid(): Promise<MermaidCompat> {
  const pele = await import('pele');
  mermaidCompat ??= createMermaidCompat(pele);
  if (typeof window !== 'undefined') {
    const w = window as unknown as { mermaid?: unknown; pele?: unknown };
    w.mermaid = mermaidCompat;
    w.pele = pele;
  }
  return mermaidCompat;
}

/** Prism grammars loaded after the core, in dependency order (each file registers itself on the global `Prism`). */
const PRISM_LANGUAGE_LOADERS: ReadonlyArray<readonly [string, () => Promise<unknown>]> = [
  ['typescript', () => import('prismjs/components/prism-typescript')],
  ['jsx', () => import('prismjs/components/prism-jsx')],
  ['tsx', () => import('prismjs/components/prism-tsx')],
  ['json', () => import('prismjs/components/prism-json')],
  ['yaml', () => import('prismjs/components/prism-yaml')],
  ['bash', () => import('prismjs/components/prism-bash')],
  ['python', () => import('prismjs/components/prism-python')],
  ['sql', () => import('prismjs/components/prism-sql')],
  ['diff', () => import('prismjs/components/prism-diff')],
  ['markdown', () => import('prismjs/components/prism-markdown')],
]

/**
 * Register the lazy loaders for libraries plugins ask for by name (Prism, PDF.js,
 * PIXI) and the KaTeX-backed math rendering functions.
 *
 * Math rendering (renderMath/finishRenderMath/loadMathJax) is now backed by
 * real KaTeX — see components/katex-loader.ts. The element returned by
 * renderMath is synchronous (shows raw source initially) and hydrates
 * asynchronously once KaTeX loads, matching plugins that immediately append
 * the element to the DOM.
 *
 * Prism, PDF.js and PIXI are fetched only when a plugin calls the loader.
 */
function registerUnsupportedLoaders(obs: Record<string, unknown>): void {
  // Lazy loaders. A failed chunk load (offline, blocked) is logged once and answers
  // `null`, the same contract the earlier stubs had, so plugins that test for an
  // unavailable library keep working instead of crashing on a rejection.
  const lazy = (api: string, load: () => Promise<unknown>) => async (): Promise<unknown> => {
    try {
      return await load();
    } catch (err) {
      errorOnce(`obsidian:${api}`, `${api}() failed to load its library`, err);
      return null;
    }
  };

  if (!obs['loadPrism']) {
    // Obsidian returns the global `Prism`; an instance a plugin already put there wins.
    obs['loadPrism'] = lazy('loadPrism', async () => {
      const w = window as unknown as { Prism?: unknown };
      if (w.Prism) return w.Prism;
      // `manual` stops Prism from re-highlighting every code block of the host page on load.
      w.Prism = { manual: true };
      const mod = await import('prismjs');
      w.Prism = mod.default ?? mod;
      // Obsidian's Prism ships the grammars of its code-block languages; plugins read them straight
      // from `Prism.languages` (CodeScript Toolkit extends `typescript`). The bare core has only
      // markup, css, clike and javascript. Order matters: a grammar extends the ones before it.
      for (const [name, load] of PRISM_LANGUAGE_LOADERS) {
        try {
          await load();
        } catch (err) {
          errorOnce(`obsidian:loadPrism:${name}`, `loadPrism() could not load the "${name}" grammar`, err);
        }
      }
      return w.Prism;
    });
  }
  if (!obs['loadPdfJs']) {
    obs['loadPdfJs'] = lazy('loadPdfJs', async () => {
      const [pdfjs, worker] = await Promise.all([
        import('pdfjs-dist'),
        import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
      ]);
      if (!pdfjs.GlobalWorkerOptions.workerSrc) pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  // Obsidian 1.15 loads PIXI lazily. Slatebase's own graph does not use it, but plugins
  // that draw with PIXI get the real library, fetched only on request.
  if (!obs['loadPixi']) {
    obs['loadPixi'] = lazy('loadPixi', async () => {
      const pixi = await import('pixi.js');
      (window as unknown as { PIXI?: unknown }).PIXI = pixi;
      return pixi;
    });
  }

  // KaTeX-backed math rendering
  if (!obs['loadMathJax']) {
    obs['loadMathJax'] = async (): Promise<unknown> => {
      const { loadKaTeX } = await import('../../components/katex-loader');
      return loadKaTeX();
    };
  }

  if (!obs['renderMath']) {
    obs['renderMath'] = (source: string, display: boolean): HTMLElement => {
      const el = document.createElement(display ? 'div' : 'span');
      el.className = display ? 'math math-block' : 'math math-inline';
      el.textContent = source;

      // Async hydration: replace text with rendered math once KaTeX loads
      import('../../components/katex-loader').then(({ loadKaTeX, renderMathToString }) => {
        loadKaTeX().then((katex) => {
          if (!katex) return; // load failed — leave text as-is
          try {
            el.innerHTML = renderMathToString(katex, source, display);
          } catch {
            el.classList.add('math-error');
            // Leave textContent as-is (raw source)
          }
        });
      });

      return el;
    };
  }

  if (!obs['finishRenderMath']) {
    obs['finishRenderMath'] = async (): Promise<void> => {
      const { loadKaTeX } = await import('../../components/katex-loader');
      await loadKaTeX(); // just ensure the library is loaded
    };
  }
}

// ─── Additional UI Components ────────────────────────────────────────────────────

/**
 * ExtraButtonComponent — Icon button used in settings rows.
 */
export class ExtraButtonComponent extends BaseComponent {
  extraSettingsEl: HTMLElement;
  private _callback: ((evt: MouseEvent) => void) | null = null;

  constructor(containerEl: HTMLElement) {
    super();
    this.extraSettingsEl = document.createElement('div');
    this.extraSettingsEl.className = 'extra-setting-button clickable-icon';
    containerEl.appendChild(this.extraSettingsEl);
    this.extraSettingsEl.addEventListener('click', (evt) => {
      if (!this.disabled && this._callback) this._callback(evt);
    });
  }

  override setDisabled(disabled: boolean): this {
    this.extraSettingsEl.classList.toggle('is-disabled', disabled);
    this.extraSettingsEl.style.pointerEvents = disabled ? 'none' : '';
    return super.setDisabled(disabled);
  }
  setTooltip(tooltip: string): this { setTooltip(this.extraSettingsEl, tooltip); return this; }
  setIcon(icon: string): this { renderComponentIcon(this.extraSettingsEl, icon); return this; }
  onClick(callback: (evt: MouseEvent) => void): this { this._callback = callback; return this; }
}

/**
 * Icon rendering shared by every settings-row icon button (ButtonComponent,
 * ExtraButtonComponent, and their Setting.add*()/SettingGroup.add*() inline
 * equivalents): a plugin's own addIcon()-registered SVG first, then the
 * Lucide-only resolver — matches ButtonComponent.setIcon() in setting-tab.ts.
 */
export function renderComponentIcon(el: HTMLElement, icon: string): void {
  el.innerHTML = '';
  const customSvg = getCustomIconSvg(icon);
  if (customSvg) {
    el.innerHTML = sizeCustomIconSvg(customSvg, 16);
    return;
  }
  renderLucideIconInto(el, icon);
}

/**
 * ColorComponent — Color picker for settings.
 */
export class ColorComponent extends ValueComponent<string> {
  colorEl: HTMLInputElement;
  private _callback: ((value: string) => void) | null = null;

  constructor(containerEl: HTMLElement) {
    super();
    this.colorEl = document.createElement('input');
    this.colorEl.type = 'color';
    this.colorEl.className = 'color-component';
    containerEl.appendChild(this.colorEl);
    this.colorEl.addEventListener('input', () => {
      if (this._callback) this._callback(this.colorEl.value);
    });
  }

  override getValue(): string { return this.colorEl.value; }
  override setValue(value: string): this { this.colorEl.value = value; return this; }
  override setDisabled(disabled: boolean): this { this.colorEl.disabled = disabled; return super.setDisabled(disabled); }
  onChange(callback: (value: string) => void): this { this._callback = callback; return this; }

  getValueRgb(): { r: number; g: number; b: number } {
    return hexToRgb(this.colorEl.value);
  }
  setValueRgb(rgb: { r: number; g: number; b: number }): this {
    this.colorEl.value = rgbToHex(rgb);
    return this;
  }
  getValueHsl(): { h: number; s: number; l: number } {
    return rgbToHsl(hexToRgb(this.colorEl.value));
  }
  setValueHsl(hsl: { h: number; s: number; l: number }): this {
    this.colorEl.value = rgbToHex(hslToRgb(hsl));
    return this;
  }
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return { r: 0, g: 0, b: 0 };
  return { r: parseInt(m[1]!, 16), g: parseInt(m[2]!, 16), b: parseInt(m[3]!, 16) };
}

function rgbToHex({ r, g, b }: { r: number; g: number; b: number }): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  const toHex = (n: number) => clamp(n).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl({ r, g, b }: { r: number; g: number; b: number }): { h: number; s: number; l: number } {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  let h = 0;
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToRgb({ h, s, l }: { h: number; s: number; l: number }): { r: number; g: number; b: number } {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let rp: number, gp: number, bp: number;
  if (h < 60) { rp = c; gp = x; bp = 0; }
  else if (h < 120) { rp = x; gp = c; bp = 0; }
  else if (h < 180) { rp = 0; gp = c; bp = x; }
  else if (h < 240) { rp = 0; gp = x; bp = c; }
  else if (h < 300) { rp = x; gp = 0; bp = c; }
  else { rp = c; gp = 0; bp = x; }
  return { r: (rp + m) * 255, g: (gp + m) * 255, b: (bp + m) * 255 };
}

/**
 * MomentFormatComponent — Date format input with live preview.
 */
export class MomentFormatComponent extends TextComponent {
  sampleEl: HTMLElement;
  private _defaultFormat = 'YYYY-MM-DD';
  private _callback: ((value: string) => void) | null = null;

  constructor(containerEl: HTMLElement) {
    // TextComponent builds the input and wires the `input` event to onChanged().
    super(containerEl);
    this.inputEl.classList.add('moment-format-input');
    this.sampleEl = document.createElement('span');
    this.sampleEl.className = 'moment-format-sample';
    containerEl.appendChild(this.sampleEl);
  }

  setDefaultFormat(defaultFormat: string): this {
    this._defaultFormat = defaultFormat;
    this.inputEl.placeholder = defaultFormat;
    this.updateSample();
    return this;
  }
  setSampleEl(sampleEl: HTMLElement): this { this.sampleEl = sampleEl; return this; }
  override getValue(): string { return this.inputEl.value || this._defaultFormat; }
  override setValue(value: string): this { this.inputEl.value = value; this.updateSample(); return this; }
  override onChange(callback: (value: string) => void): this { this._callback = callback; return this; }
  override onChanged(): void {
    this.updateSample();
    if (this._callback) this._callback(this.getValue());
  }
  updateSample(): void {
    const m = (window as unknown as { moment?: { (): { format: (f: string) => string } } }).moment;
    if (m) this.sampleEl.textContent = m().format(this.getValue());
  }
}

/**
 * ProgressBarComponent — Progress bar for settings.
 */
export class ProgressBarComponent extends ValueComponent<number> {
  progressEl: HTMLElement;
  private _value = 0;

  constructor(containerEl: HTMLElement) {
    super();
    this.progressEl = document.createElement('progress');
    this.progressEl.className = 'progress-bar';
    (this.progressEl as HTMLProgressElement).max = 100;
    containerEl.appendChild(this.progressEl);
  }

  override getValue(): number { return this._value; }
  override setValue(value: number): this {
    this._value = value;
    (this.progressEl as HTMLProgressElement).value = value;
    return this;
  }
  override setDisabled(disabled: boolean): this {
    this.progressEl.classList.toggle('is-disabled', disabled);
    return super.setDisabled(disabled);
  }
}

/**
 * AbstractInputSuggest — Base class for input autocomplete.
 * Templater, Various Complements and QuickAdd use this for file/folder/tag
 * suggest inputs in settings tabs.
 *
 * Real Obsidian: Component -> PopoverSuggest -> AbstractInputSuggest. Built as a
 * factory (not a static class) because PopoverSuggest only exists on
 * `window.obsidian` once installObsidianGlobals() has run — see its call site in
 * registerObsidianApiExtensions() below, which passes that class in at register
 * time so Component's registerEvent/registerDomEvent/addChild are inherited for
 * real, not reimplemented here.
 *
 * Real Obsidian's own base implementation drives an `input`/`keydown`/`blur`
 * trigger loop off `textInputEl` and renders into `this.suggestEl`; this mirrors
 * that (own popover element assigned onto the inherited `suggestEl` field, so
 * code that reads `this.suggestEl` directly — rare, but some plugins do it for
 * custom CSS targeting — sees the real, live dropdown, not an unused stand-in).
 * `EditorSuggest`'s CM6-driven trigger loop (editor-suggest-manager.ts) is the
 * closer sibling in spirit than a literal code source here: same positioned
 * popover + keyboard-nav pattern, different anchor (a plain element's
 * `getBoundingClientRect()` instead of `coordsAtPos()`).
 */
type PopoverSuggestBase = new (app: unknown) => {
  app: unknown;
  suggestEl: HTMLElement;
  open(): void;
  close(): void;
  registerDomEvent(el: EventTarget, event: string, handler: EventListenerOrEventListenerObject): void;
  renderSuggestion(value: unknown, el: HTMLElement): void;
  selectSuggestion(value: unknown, evt: MouseEvent | KeyboardEvent): void;
};

function createAbstractInputSuggestClass(PopoverSuggest: PopoverSuggestBase) {
  return class AbstractInputSuggest extends PopoverSuggest {
    textInputEl: HTMLInputElement | HTMLDivElement;
    limit = 100;
    private _selectCallback: ((value: unknown, evt: MouseEvent | KeyboardEvent) => void) | null = null;
    private _popover: InputSuggestPopover;
    private _items: unknown[] = [];
    private _selectedIndex = -1;
    private _generation = 0;

    constructor(app: unknown, textInputEl: HTMLInputElement | HTMLDivElement) {
      super(app);
      this.textInputEl = textInputEl;
      this._popover = new InputSuggestPopover({
        onSelect: (index, evt) => this._confirmSelectionAt(index, evt),
        onHover: (index) => this._setSelectedIndex(index),
      });
      // See class doc: this makes `this.suggestEl` the actual rendered dropdown.
      this.suggestEl = this._popover.element;

      this.registerDomEvent(textInputEl, 'input', () => { void this._handleInput(); });
      this.registerDomEvent(textInputEl, 'keydown', (evt) => this._handleKeydown(evt as KeyboardEvent));
      // A suggestion's own mousedown handler (see InputSuggestPopover.render())
      // preventDefault()s, so clicking a suggestion never blurs textInputEl and
      // never reaches here. This only fires for a genuine focus-away.
      this.registerDomEvent(textInputEl, 'blur', () => this.close());
    }

    setValue(value: string): void {
      if (this.textInputEl instanceof HTMLInputElement) {
        this.textInputEl.value = value;
      } else {
        this.textInputEl.textContent = value;
      }
    }

    getValue(): string {
      if (this.textInputEl instanceof HTMLInputElement) return this.textInputEl.value;
      return this.textInputEl.textContent ?? '';
    }

    onSelect(callback: (value: unknown, evt: MouseEvent | KeyboardEvent) => void): this {
      this._selectCallback = callback;
      return this;
    }

    selectSuggestion(value: unknown, evt: MouseEvent | KeyboardEvent): void {
      if (this._selectCallback) this._selectCallback(value, evt);
    }

    getSuggestions(_query: string): unknown[] | Promise<unknown[]> { return []; }

    /**
     * Hook called with the results right after the dropdown is rendered. Obsidian's own method of
     * this name is internal, but plugins (Iconic) wrap `prototype.showSuggestions` to decorate the
     * rendered rows, so it has to exist as a real method. The rendering itself happens before.
     */
    showSuggestions(_items: unknown[]): void {}

    open(): void {
      if (this._items.length > 0) this._popover.render(this._items, this, this.textInputEl);
    }

    close(): void {
      this._popover.hide();
      this._items = [];
      this._selectedIndex = -1;
      this._generation++;
    }

    // ─── Private: trigger loop ─────────────────────────────────────────────

    private async _handleInput(): Promise<void> {
      const gen = ++this._generation;
      const query = this.getValue();

      let items: unknown[];
      try {
        const result = this.getSuggestions(query);
        items = result instanceof Promise ? await result : result;
      } catch (err) {
        console.error('[AbstractInputSuggest] Error in getSuggestions:', err);
        items = [];
      }

      if (gen !== this._generation) return; // superseded by a later keystroke

      const limit = this.limit > 0 ? this.limit : 100;
      this._items = items.slice(0, limit);
      this._selectedIndex = this._items.length > 0 ? 0 : -1;

      if (this._items.length === 0) {
        this._popover.hide();
        return;
      }
      this._popover.render(this._items, this, this.textInputEl);
      this._popover.setSelectedIndex(0);
      try {
        this.showSuggestions(this._items);
      } catch (err) {
        console.error('[AbstractInputSuggest] Error in showSuggestions:', err);
      }
    }

    private _handleKeydown(evt: KeyboardEvent): void {
      if (!this._popover.isVisible || this._items.length === 0) return;
      switch (evt.key) {
        case 'ArrowDown':
          evt.preventDefault();
          this._setSelectedIndex((this._selectedIndex + 1 + this._items.length) % this._items.length);
          break;
        case 'ArrowUp':
          evt.preventDefault();
          this._setSelectedIndex((this._selectedIndex - 1 + this._items.length) % this._items.length);
          break;
        case 'Enter':
          evt.preventDefault();
          evt.stopPropagation();
          this._confirmSelectionAt(this._selectedIndex, evt);
          break;
        case 'Escape':
          evt.preventDefault();
          evt.stopPropagation();
          this.close();
          break;
      }
    }

    private _setSelectedIndex(index: number): void {
      if (index < 0 || index >= this._items.length) return;
      this._selectedIndex = index;
      this._popover.setSelectedIndex(index);
    }

    private _confirmSelectionAt(index: number, evt: MouseEvent | KeyboardEvent): void {
      if (index < 0 || index >= this._items.length) return;
      const item = this._items[index];
      // Close before selectSuggestion(): plugin overrides commonly call
      // setValue()/close() themselves too, and closing first means a
      // subsequent setValue()-triggered 'input' event starts from clean state
      // instead of racing this trigger loop's own in-flight generation.
      this.close();
      this.selectSuggestion(item, evt);
    }
  };
}

// ─── MarkdownPreviewRenderer ─────────────────────────────────────────────────────

/** Language -> handler table of `registerCodeBlockPostProcessor` (Obsidian's `codeBlockPostProcessors`). */
const codeBlockPostProcessors: Record<string, { handler: unknown; pluginId: string }> = Object.create(null)
/** Languages this table handed to the real registry (removed again on unregister). */
const mirroredCodeBlockLanguages = new Set<string>()

/** Local tracking array for unregister support (maps processor → pluginId). */
const postProcessorTracking: Array<{ processor: (el: HTMLElement, ctx: unknown) => unknown; pluginId: string; sortOrder: number }> = [];

/**
 * MarkdownPreviewRenderer — Static class for registering post processors.
 *
 * Now bridges into the real code-block-processor-registry so that registered
 * post-processors actually run during markdown rendering (ViewMode + Live Preview).
 */
export class MarkdownPreviewRenderer {
  static registerPostProcessor(postProcessor: (el: HTMLElement, ctx: unknown) => unknown, sortOrder?: number): void {
    const pluginId = getCurrentPluginId() ?? 'unknown'
    const order = sortOrder ?? 0
    // Register in the REAL registry (the one that runPostProcessors() reads from)
    registerPostProcessorReal(postProcessor as (el: HTMLElement, ctx: unknown) => Promise<void> | void, pluginId, order)
    // Track locally for unregister support
    postProcessorTracking.push({ processor: postProcessor, pluginId, sortOrder: order })
  }

  static unregisterPostProcessor(postProcessor: (el: HTMLElement, ctx: unknown) => unknown): void {
    const idx = postProcessorTracking.findIndex(p => p.processor === postProcessor);
    if (idx >= 0) postProcessorTracking.splice(idx, 1);
    // Note: The real registry uses unregisterAllForPlugin(pluginId) for cleanup,
    // which is called during plugin deactivation. Individual unregister is a
    // best-effort removal from our tracking — the real cleanup happens at plugin unload.
  }

  /**
   * Obsidian-internal (not in obsidian.d.ts; real Obsidian calls it from
   * `registerMarkdownCodeBlockProcessor` and plugins such as fix-require-modules
   * call it directly). Like Obsidian it keeps its own language -> handler table
   * and throws when the language is already registered there. Reading view
   * rendering in Obsidian runs through `registerPostProcessor`, so the handler is
   * handed to the real registry only when no processor owns the language yet
   * (`registerMarkdownCodeBlockProcessor` already did that in the usual case).
   */
  static registerCodeBlockPostProcessor(
    language: string,
    handler: (source: string, el: HTMLElement, ctx: unknown) => unknown,
  ): void {
    if (Object.prototype.hasOwnProperty.call(codeBlockPostProcessors, language)) {
      throw new Error(`Code block postprocessor for language ${language} is already registered`)
    }
    const pluginId = getCurrentPluginId() ?? 'unknown'
    codeBlockPostProcessors[language] = { handler, pluginId }
    if (!hasCodeBlockProcessor(language)) {
      registerCodeBlockProcessorReal(
        language,
        handler as import('./code-block-processor-registry').CodeBlockHandler,
        pluginId,
        0,
      )
      mirroredCodeBlockLanguages.add(language)
    }
  }

  /** Obsidian-internal counterpart of {@link registerCodeBlockPostProcessor}. */
  static unregisterCodeBlockPostProcessor(language: string): void {
    delete codeBlockPostProcessors[language]
    if (mirroredCodeBlockLanguages.delete(language)) unregisterCodeBlockProcessorReal(language)
  }

  static createCodeBlockPostProcessor(
    language: string,
    handler: (source: string, el: HTMLElement, ctx: unknown) => unknown
  ): (el: HTMLElement, ctx: unknown) => void {
    return (el: HTMLElement, ctx: unknown) => {
      const codeBlocks = el.querySelectorAll(`code.language-${language}`);
      for (const code of codeBlocks) {
        const pre = code.parentElement;
        if (!pre || pre.tagName !== 'PRE') continue;
        const source = code.textContent ?? '';
        const container = document.createElement('div');
        container.className = `block-language-${language}`;
        pre.replaceWith(container);
        handler(source, container, ctx);
      }
    };
  }

  /** Get all registered post processors (used internally). */
  static getPostProcessors(): Array<{ processor: (el: HTMLElement, ctx: unknown) => unknown; sortOrder: number }> {
    return postProcessorTracking;
  }
}

/**
 * Drops the `registerCodeBlockPostProcessor` entries of a plugin on unload
 * (Obsidian does this through the plugin's `register()` callbacks), so a reload
 * can register the same language again. The real registry is cleaned separately
 * by `unregisterAllForPlugin`.
 */
export function unregisterCodeBlockPostProcessorsForPlugin(pluginId: string): void {
  for (const language of Object.keys(codeBlockPostProcessors)) {
    if (codeBlockPostProcessors[language]?.pluginId !== pluginId) continue
    delete codeBlockPostProcessors[language]
    mirroredCodeBlockLanguages.delete(language)
  }
}

// ─── Encoding Utilities ──────────────────────────────────────────────────────────

/**
 * Convert an ArrayBuffer to a base64 string.
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

/**
 * Convert a base64 string to an ArrayBuffer.
 */
export function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer as ArrayBuffer;
}

/**
 * Convert a hex string to an ArrayBuffer.
 */
export function hexToArrayBuffer(hex: string): ArrayBuffer {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.slice(i, i + 2), 16);
  }
  return bytes.buffer as ArrayBuffer;
}

/**
 * Convert an ArrayBuffer to a hex string.
 */
export function arrayBufferToHex(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

// ─── Frontmatter Utilities ───────────────────────────────────────────────────────

/**
 * Parse frontmatter aliases from a CachedMetadata frontmatter object.
 * Returns an array of alias strings, or null.
 */
export function parseFrontMatterAliases(frontmatter: Record<string, unknown> | null): string[] | null {
  if (!frontmatter) return null;
  const aliases = frontmatter['aliases'] ?? frontmatter['alias'];
  if (!aliases) return null;
  if (Array.isArray(aliases)) return aliases.map(String);
  if (typeof aliases === 'string') return aliases.split(/[,\n]+/).map(s => s.trim()).filter(Boolean);
  return null;
}

// ─── Tooltip Utility ─────────────────────────────────────────────────────────────

/**
 * Attach a tooltip to an element that shows on hover.
 * Obsidian uses this for hover tooltips on UI elements.
 */
export function setTooltip(el: HTMLElement, tooltip: string, options?: { placement?: string; delay?: number }): void {
  el.setAttribute('aria-label', tooltip);
  // Obsidian renders tooltips itself from aria-label and never sets `title`;
  // Slatebase does the same via GlobalTooltip. Setting `title` as well produced
  // two overlapping tooltips — the browser's native one and ours.
  el.removeAttribute('title');
  if (options?.placement) el.setAttribute('data-tooltip-position', options.placement);
}

/**
 * Manually trigger a tooltip to appear over an element.
 */
export function displayTooltip(targetEl: HTMLElement, content: string, options?: { placement?: string }): void {
  setTooltip(targetEl, content, options);
}

// ─── Heading Utilities ───────────────────────────────────────────────────────────

/**
 * Normalize a heading string for link matching.
 * Strips special characters and collapses spaces.
 */
export function stripHeading(heading: string): string {
  return heading
    .replace(/[^\w\s\u00C0-\u024F\u1E00-\u1EFF-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Prepare a heading for use in a link.
 * Strips problematic characters that could break links.
 */
export function stripHeadingForLink(heading: string): string {
  return heading
    .replace(/[#|^[\]\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Registration Function ───────────────────────────────────────────────────────

/**
 * Register all API extensions onto window.obsidian and global scope.
 * Call this AFTER the base shims in setting-tab.ts have been registered.
 */
export function registerObsidianApiExtensions(): void {
  if (typeof window === 'undefined') return;
  const obs = window.obsidian as Record<string, unknown> | undefined;
  if (!obs) return;

  // Icon functions are registered by install-globals.ts, before this function
  // runs — see the file header for why they don't live here.

  // Events class
  if (!obs['Events']) obs['Events'] = Events;
  if (!obs['SecretStorage']) obs['SecretStorage'] = SecretStorage;

  // Scope & Keymap
  if (!obs['Scope']) obs['Scope'] = Scope;
  if (!obs['Keymap']) obs['Keymap'] = Keymap;

  // Reference iteration, task collection, property ids, App
  if (!obs['iterateRefs']) obs['iterateRefs'] = iterateRefs;
  if (!obs['iterateCacheRefs']) obs['iterateCacheRefs'] = iterateCacheRefs;
  if (!obs['parsePropertyId']) obs['parsePropertyId'] = parsePropertyId;
  if (!obs['Tasks']) obs['Tasks'] = Tasks;
  if (!obs['PopoverState']) obs['PopoverState'] = PopoverState;
  if (!obs['App']) obs['App'] = App;

  // Utility functions
  if (!obs['parseYaml']) obs['parseYaml'] = parseYaml;
  if (!obs['stringifyYaml']) obs['stringifyYaml'] = stringifyYaml;
  if (!obs['getAllTags']) obs['getAllTags'] = getAllTags;
  if (!obs['parseLinktext']) obs['parseLinktext'] = parseLinktext;
  if (!obs['getLinkpath']) obs['getLinkpath'] = getLinkpath;
  if (!obs['htmlToMarkdown']) obs['htmlToMarkdown'] = htmlToMarkdown;
  if (!obs['sanitizeHTMLToDom']) obs['sanitizeHTMLToDom'] = sanitizeHTMLToDom;
  if (!obs['getFrontMatterInfo']) obs['getFrontMatterInfo'] = getFrontMatterInfo;
  if (!obs['parseFrontMatterEntry']) obs['parseFrontMatterEntry'] = parseFrontMatterEntry;
  if (!obs['parseFrontMatterStringArray']) obs['parseFrontMatterStringArray'] = parseFrontMatterStringArray;
  if (!obs['prepareFuzzySearch']) obs['prepareFuzzySearch'] = prepareFuzzySearch;
  if (!obs['prepareSimpleSearch']) obs['prepareSimpleSearch'] = prepareSimpleSearch;
  if (!obs['fuzzySearch']) obs['fuzzySearch'] = fuzzySearch;
  if (!obs['sortSearchResults']) obs['sortSearchResults'] = sortSearchResults;
  if (!obs['renderResults']) obs['renderResults'] = renderResults;
  if (!obs['renderMatches']) obs['renderMatches'] = renderMatches;

  // Subpath resolution
  if (!obs['resolveSubpath']) obs['resolveSubpath'] = resolveSubpath;

  // Blob / async module loaders
  if (!obs['getBlobArrayBuffer']) obs['getBlobArrayBuffer'] = getBlobArrayBuffer;
  if (!obs['loadMermaid']) obs['loadMermaid'] = loadMermaid;
  registerUnsupportedLoaders(obs);

  // Encoding utilities
  if (!obs['arrayBufferToBase64']) obs['arrayBufferToBase64'] = arrayBufferToBase64;
  if (!obs['base64ToArrayBuffer']) obs['base64ToArrayBuffer'] = base64ToArrayBuffer;
  if (!obs['hexToArrayBuffer']) obs['hexToArrayBuffer'] = hexToArrayBuffer;
  if (!obs['arrayBufferToHex']) obs['arrayBufferToHex'] = arrayBufferToHex;

  // Frontmatter utilities
  if (!obs['parseFrontMatterAliases']) obs['parseFrontMatterAliases'] = parseFrontMatterAliases;

  // Heading utilities
  if (!obs['stripHeading']) obs['stripHeading'] = stripHeading;
  if (!obs['stripHeadingForLink']) obs['stripHeadingForLink'] = stripHeadingForLink;

  // Tooltip utilities
  if (!obs['setTooltip']) obs['setTooltip'] = setTooltip;
  if (!obs['displayTooltip']) obs['displayTooltip'] = displayTooltip;

  // UI Components
  if (!obs['ExtraButtonComponent']) obs['ExtraButtonComponent'] = ExtraButtonComponent;
  if (!obs['ColorComponent']) obs['ColorComponent'] = ColorComponent;
  if (!obs['MomentFormatComponent']) obs['MomentFormatComponent'] = MomentFormatComponent;
  if (!obs['ProgressBarComponent']) obs['ProgressBarComponent'] = ProgressBarComponent;
  if (!obs['AbstractInputSuggest']) {
    const PopoverSuggestClass = obs['PopoverSuggest'] as PopoverSuggestBase | undefined;
    if (PopoverSuggestClass) {
      obs['AbstractInputSuggest'] = createAbstractInputSuggestClass(PopoverSuggestClass);
    }
  }

  // MarkdownPreviewRenderer
  if (!obs['MarkdownPreviewRenderer']) obs['MarkdownPreviewRenderer'] = MarkdownPreviewRenderer;

  // apiVersion string
  if (!obs['apiVersion']) obs['apiVersion'] = OBSIDIAN_API_VERSION;

  // Global DOM helpers
  const win = window as unknown as Record<string, unknown>;
  if (!win['createEl']) win['createEl'] = createEl;
  if (!win['createDiv']) win['createDiv'] = createDiv;
  if (!win['createSpan']) win['createSpan'] = createSpan;
  if (!win['createFragment']) win['createFragment'] = createFragment;

  // Install DOM prototype extensions
  installDomExtensions();
}

// ─── DOM Prototype Extensions ────────────────────────────────────────────────────

/**
 * Install Obsidian's DOM prototype extensions on Node, Element, HTMLElement.
 * These are used by many plugins for DOM manipulation.
 */
function installDomExtensions(): void {
  // Node.createEl
  if (!('createEl' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'createEl', {
      value: function (this: Node, tag: string, o?: unknown, callback?: (el: HTMLElement) => void): HTMLElement {
        const el = createEl(tag as keyof HTMLElementTagNameMap, o as string | undefined, callback);
        this.appendChild(el);
        return el;
      },
      writable: true,
      configurable: true,
    });
  }

  // Node.createDiv
  if (!('createDiv' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'createDiv', {
      value: function (this: Node, o?: unknown, callback?: (el: HTMLDivElement) => void): HTMLDivElement {
        const el = createDiv(o as string | undefined, callback);
        this.appendChild(el);
        return el;
      },
      writable: true,
      configurable: true,
    });
  }

  // Node.createSpan
  if (!('createSpan' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'createSpan', {
      value: function (this: Node, o?: unknown, callback?: (el: HTMLSpanElement) => void): HTMLSpanElement {
        const el = createSpan(o as string | undefined, callback);
        this.appendChild(el);
        return el;
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.addClass / addClasses
  if (!('addClass' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'addClass', {
      value: function (this: Element, ...classes: string[]): void {
        this.classList.add(...classes);
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('addClasses' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'addClasses', {
      value: function (this: Element, classes: string[]): void {
        this.classList.add(...classes);
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.removeClass / removeClasses
  if (!('removeClass' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'removeClass', {
      value: function (this: Element, ...classes: string[]): void {
        this.classList.remove(...classes);
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('removeClasses' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'removeClasses', {
      value: function (this: Element, classes: string[]): void {
        this.classList.remove(...classes);
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.toggleClass
  if (!('toggleClass' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'toggleClass', {
      value: function (this: Element, classes: string | string[], value: boolean): void {
        const list = Array.isArray(classes) ? classes : [classes];
        for (const cls of list) this.classList.toggle(cls, value);
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.hasClass
  if (!('hasClass' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'hasClass', {
      value: function (this: Element, cls: string): boolean {
        return this.classList.contains(cls);
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.setText / getText
  if (!('setText' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'setText', {
      value: function (this: Element, val: string | DocumentFragment): void {
        applyElementText(this, val);
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('getText' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getText', {
      value: function (this: Element): string {
        return this.textContent ?? '';
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.setAttr / setAttrs / getAttr
  if (!('setAttr' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'setAttr', {
      value: function (this: Element, name: string, value: string | number | boolean | null): void {
        if (value === null || value === undefined) this.removeAttribute(name);
        else this.setAttribute(name, String(value));
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('setAttrs' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'setAttrs', {
      value: function (this: Element, obj: Record<string, string | number | boolean | null>): void {
        for (const [k, v] of Object.entries(obj)) {
          if (v === null || v === undefined) this.removeAttribute(k);
          else this.setAttribute(k, String(v));
        }
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('getAttr' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'getAttr', {
      value: function (this: Element, name: string): string | null {
        return this.getAttribute(name);
      },
      writable: true,
      configurable: true,
    });
  }

  // HTMLElement.show / hide / toggle
  if (!('show' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'show', {
      value: function (this: HTMLElement): void { this.style.display = ''; },
      writable: true,
      configurable: true,
    });
  }

  if (!('hide' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'hide', {
      value: function (this: HTMLElement): void { this.style.display = 'none'; },
      writable: true,
      configurable: true,
    });
  }

  if (!('toggle' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'toggle', {
      value: function (this: HTMLElement, show: boolean): void {
        this.style.display = show ? '' : 'none';
      },
      writable: true,
      configurable: true,
    });
  }

  // HTMLElement.onClickEvent — shorthand for addEventListener('click', ...),
  // returns `this` for chaining. Kept in sync with the copy in
  // install-globals.ts (which registers first and so actually wins the
  // guard below at runtime; this one exists for plugins loaded via a path
  // that only calls registerObsidianApiExtensions()).
  if (!('onClickEvent' in HTMLElement.prototype)) {
    Object.defineProperty(HTMLElement.prototype, 'onClickEvent', {
      value: function (this: HTMLElement, callback: (this: HTMLElement, ev: MouseEvent) => unknown, options?: boolean | AddEventListenerOptions): HTMLElement {
        this.addEventListener('click', callback as EventListener, options);
        return this;
      },
      writable: true,
      configurable: true,
    });
  }

  // Node.detach (remove from parent)
  if (!('detach' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'detach', {
      value: function (this: Node): void { this.parentNode?.removeChild(this); },
      writable: true,
      configurable: true,
    });
  }

  // Node.empty (remove all children)
  if (!('empty' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'empty', {
      value: function (this: Node): void { while (this.firstChild) this.removeChild(this.firstChild); },
      writable: true,
      configurable: true,
    });
  }

  // Node.appendText (append a text node)
  if (!('appendText' in Node.prototype)) {
    Object.defineProperty(Node.prototype, 'appendText', {
      value: function (this: Node, val: string): void {
        this.appendChild(document.createTextNode(val));
      },
      writable: true,
      configurable: true,
    });
  }

  // Element.find / findAll
  if (!('find' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'find', {
      value: function (this: Element, selector: string): Element | null {
        return this.querySelector(selector);
      },
      writable: true,
      configurable: true,
    });
  }

  if (!('findAll' in Element.prototype)) {
    Object.defineProperty(Element.prototype, 'findAll', {
      value: function (this: Element, selector: string): HTMLElement[] {
        return Array.from(this.querySelectorAll(selector));
      },
      writable: true,
      configurable: true,
    });
  }
}
