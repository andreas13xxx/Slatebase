/**
 * PluginLoader — Loads, evaluates, and manages the lifecycle of Obsidian-compatible plugins.
 *
 * Responsibilities:
 * - Load plugin bundles as ES modules via Blob URL + dynamic import()
 * - Instantiate exported Plugin class with AppShim
 * - Handle missing/invalid exports, syntax errors, runtime exceptions
 * - Async loading after First Contentful Paint (max 50ms FCP delay)
 * - Lifecycle: activate (onload with 60s timeout), deactivate (onunload + full cleanup)
 * - Exception handling: mark as error, log, continue with remaining plugins
 *
 * CSP: Plugin bundles are executed via Blob URL + dynamic import() (see evaluateBundle()).
 * This does NOT require 'unsafe-eval' in script-src. It DOES require 'blob:' in script-src
 * so the browser permits importing the generated blob: URL as a JavaScript module.
 * No eval() or new Function() is used anywhere in this module or in sandbox.ts.
 *
 * @module plugin-loader
 */

import { beginPluginOnload, endPluginOnload } from './layout-ready-queue';
import type { PluginManifest } from './manifest-parser';
import type {
  IAppShim,
  IPluginSandbox,
  PluginInstance,
  PluginManifestData,
} from './types';
import { BundleEvaluationError, LifecycleError } from './errors';
import { beginUnloadWindow } from './unload-rejections';
import { Scope } from './obsidian-api-extensions';

// Populates the `window.obsidian` namespace that the injected
// `require('obsidian')` hands to every evaluated bundle. Called here rather than
// relied upon transitively, so the namespace is guaranteed complete no matter
// which entry point reaches the loader first. Idempotent.
import { installObsidianGlobals } from './install-globals';
import { withPluginContextAsync, getScopedCmView, getCurrentPluginId, withPluginConstructionWiring } from './plugin-execution-context';
import { containAsyncUnload, takePendingUnload } from './async-lifecycle';
import { createBrowserPathShim } from './browser-path-shim';
import { detectPlatform, readPlatformEnvironment } from './platform-detection';
import { bundleUsesBrotli, loadBrotliDecoder } from './brotli-decoder';
import { preloadAllBuiltInIcons } from './lucide-icons';
import { loadAllMomentLocales } from '../../utils/momentLocales';
// Node's Buffer — plugins that bundle git/crypto tooling (e.g. obsidian-git's
// isomorphic-git dependency) reference it directly at module top level, not
// just inside onload(), so it must exist before the bundle evaluates.
import { Buffer } from 'buffer';
import { withPluginDir } from './plugin-dir';
import { showToast } from '../../components/ToastNotification';
import { translateNow } from '../../i18n';

// ─── Types ─────────────────────────────────────────────────────────────────────

/** Internal plugin status used by the loader */
export type PluginLoaderStatus = 'loaded' | 'active' | 'error' | 'deactivated';

/** Internal record for a loaded plugin */
export interface PluginRecord {
  instance: PluginInstance;
  status: PluginLoaderStatus;
  manifest: PluginManifest;
  /** The plugin's own `onload()` promise while it is still running (cleared once settled). */
  pendingOnload?: Promise<void>;
  /**
   * Set as soon as deactivation starts. `status` only becomes 'deactivated' at the very end (deactivation may wait
   * for onload/onunload), so a still-running activation checks this flag to know it must not resurrect or fail it.
   */
  deactivating?: boolean;
}

/**
 * IPluginLoader — Interface for the plugin loader module.
 */
export interface IPluginLoader {
  /** Load and evaluate a plugin bundle */
  loadPlugin(pluginId: string, bundle: string, manifest: PluginManifest): Promise<PluginInstance>;
  /** Activate a loaded plugin (calls onload) */
  activatePlugin(pluginId: string): Promise<void>;
  /** Deactivate a plugin (calls onunload + cleanup); optionally suppresses the status callback for runtime-only unloads */
  deactivatePlugin(pluginId: string, notifyStatusChange?: boolean): Promise<void>;
  /** Deactivate and remove a plugin instance so a later enable evaluates a fresh bundle */
  unloadPlugin(pluginId: string, notifyStatusChange?: boolean): Promise<void>;
  /** Uninstall a plugin completely */
  uninstallPlugin(pluginId: string): Promise<void>;
  /** Get all loaded plugin instances */
  getPlugins(): Map<string, PluginInstance>;
  /** Get a specific plugin instance */
  getPlugin(pluginId: string): PluginInstance | undefined;
}

/**
 * BundleEvaluator — Function that evaluates a plugin bundle string and returns the module.
 * Can be swapped for testing purposes.
 */
export type BundleEvaluator = (bundle: string) => Promise<Record<string, unknown>>;

/** Dependencies injected into the PluginLoader via constructor */
export interface PluginLoaderDeps {
  /** Factory function that creates an AppShim for a given plugin */
  appShimFactory: (pluginId: string) => IAppShim;
  /** Plugin sandbox reference for resource cleanup */
  sandbox: IPluginSandbox;
  /** Callback when plugin status changes (for UI updates) */
  onStatusChange: (pluginId: string, status: PluginLoaderStatus, error?: string) => void;
  /** Optional bundle evaluator (defaults to Blob URL + dynamic import) */
  bundleEvaluator?: BundleEvaluator;
  /** Optional hook called after plugin instantiation (before activation). Used to wire addCommand etc. */
  onPluginInstantiated?: (pluginId: string, instance: PluginInstance) => void;
}

/** Timeout for onload() in milliseconds */
const ONLOAD_TIMEOUT_MS = 60_000;

/**
 * How long deactivatePlugin() waits for an `async onunload()` to settle before
 * cleaning up anyway. Short: teardown that takes longer than this is hung, and
 * the vault switch waiting on it must not be.
 */
const ONUNLOAD_TIMEOUT_MS = 3_000;

// ─── Implementation ────────────────────────────────────────────────────────────

const noticedUnsupported = new Set<string>();

/**
 * Node `process.platform` value of the machine the browser runs on, the way Obsidian desktop reports it.
 * Mobile browsers get 'linux' too: Obsidian mobile has no `process`, and plugins branch on `Platform`
 * there, so an unambiguous Node name is safer than a made-up one.
 */
export function hostProcessPlatform(): 'darwin' | 'win32' | 'linux' {
  const p = detectPlatform(readPlatformEnvironment())
  if (p.isMacOS) return 'darwin'
  if (p.isWin) return 'win32'
  return 'linux'
}

/**
 * Tells the user, once per plugin and feature, that a plugin used a Node/Electron feature a
 * browser cannot provide. The console warning alone leaves the user wondering why nothing happens.
 */
function notifyUnsupportedFeature(pluginId: string, feature: string): void {
  const key = `${pluginId}::${feature}`;
  if (noticedUnsupported.has(key)) return;
  noticedUnsupported.add(key);
  // Starting programs is the reason a plugin such as Terminal cannot work at all; say that instead of the generic text.
  const startsProcesses = /^(node:)?(child_process|worker_threads|cluster|node-pty)(\.|$)/.test(feature);
  showToast('warning', translateNow(startsProcesses ? 'pluginUnsupported.processes' : 'pluginUnsupported.feature', { plugin: pluginId, feature }));
}

/**
 * PluginLoader — Manages plugin bundle evaluation, instantiation, and lifecycle.
 *
 * Tracks plugin state internally and delegates resource cleanup to the PluginSandbox.
 */
/** Blob URL of each evaluated bundle -> plugin id, so a call stack can be traced back to its plugin. */
const bundleOwners = new Map<string, string>();

/** Remember which plugin a bundle's blob URL belongs to. */
export function registerBundleUrl(url: string, pluginId: string): void {
  bundleOwners.set(url, pluginId);
}

/**
 * Plugin that called the shared `window.require`. Reads the call stack for bundle blob URLs: that
 * stays right after an await, where the ambient context is already gone or names another plugin.
 * The first bundle frame is `window.require` itself (installed by whichever bundle ran first), so
 * it is skipped (`skipBundleFrames` = 1); a caller outside the bundle, such as a shim, passes 0. Falls back to the ambient context when no bundle frame is on the stack.
 */
export function getCallingPluginId(skipBundleFrames = 1): string | null {
  const urls = (new Error().stack ?? '').match(/blob:[^\s)]+?(?=:\d+:\d+)/g) ?? [];
  const caller = urls[skipBundleFrames];
  return (caller ? bundleOwners.get(caller) : undefined) ?? getCurrentPluginId();
}

/**
 * The browser limit behind an error, if it is a known one raised by a Slatebase stub
 * (`slatebaseUnsupported`, e.g. "fs.realpath" or "child_process.exec"); looks through `cause` once.
 */
function browserLimitOf(err: unknown): string | undefined {
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    const v = (e as { slatebaseUnsupported?: unknown } | null | undefined)?.slatebaseUnsupported;
    if (typeof v === 'string') return v;
  }
  return undefined;
}

export class PluginLoader implements IPluginLoader {
  private readonly plugins: Map<string, PluginRecord> = new Map();
  /**
   * Loads and activations that are still running, per plugin. A second caller (Lazy Loader's
   * `enablePlugin`, a double toggle, the startup load) joins the running one instead of starting its own:
   * two instances would register everything twice and the first one would never be unloaded.
   */
  private readonly loading: Map<string, Promise<PluginInstance>> = new Map();
  private readonly activating: Map<string, Promise<void>> = new Map();
  private readonly deps: PluginLoaderDeps;

  constructor(deps: PluginLoaderDeps) {
    this.deps = deps;
    // The namespace must be complete before any bundle evaluates.
    installObsidianGlobals();
    (window as unknown as { __slatebasePath?: ReturnType<typeof createBrowserPathShim> }).__slatebasePath ??= createBrowserPathShim();
    (window as unknown as { Buffer?: typeof Buffer }).Buffer ??= Buffer;
  }

  /**
   * Load and evaluate a plugin bundle.
   *
   * The bundle is expected to have a default export of a Plugin class constructor.
   * Uses Blob URL + dynamic import() for ES module evaluation.
   *
   * @param pluginId - Unique plugin identifier
   * @param bundle - JavaScript source code string (the main.js content)
   * @param manifest - Validated plugin manifest
   * @returns The instantiated PluginInstance
   * @throws BundleEvaluationError if the bundle cannot be evaluated or has invalid exports
   */
  async loadPlugin(pluginId: string, bundle: string, manifest: PluginManifest): Promise<PluginInstance> {
    const running = this.loading.get(pluginId);
    if (running) return running;
    const existing = this.plugins.get(pluginId);
    if (existing && !existing.deactivating && (existing.status === 'loaded' || existing.status === 'active')) return existing.instance;
    const started = this.loadPluginOnce(pluginId, bundle, manifest);
    this.loading.set(pluginId, started);
    try {
      return await started;
    } finally {
      this.loading.delete(pluginId);
    }
  }

  private async loadPluginOnce(pluginId: string, bundle: string, manifest: PluginManifest): Promise<PluginInstance> {
    let module: Record<string, unknown>;

    try {
      // Some plugins (e.g. Excalidraw) resolve icons once into a frozen
      // React tree at module top level via getIcon() — see
      // preloadAllBuiltInIcons's docs for why that needs the icon cache
      // warmed *before* the bundle's own code runs, not just before onload().
      // Moment's locales beyond German load lazily too and must be in place
      // before a plugin reads them (see utils/momentLocales.ts).
      await Promise.all([preloadAllBuiltInIcons(), loadAllMomentLocales()]);
      module = await this.evaluateBundle(bundle, pluginId);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const bundleError = new BundleEvaluationError(pluginId, error);
      this.setStatus(pluginId, 'error', manifest, bundleError.message);
      console.error(`[PluginLoader] Plugin "${pluginId}" failed to evaluate:`, error);
      throw bundleError;
    }

    // Check that module.default is a constructor function
    const PluginClass = module['default'];
    if (!PluginClass || typeof PluginClass !== 'function') {
      const error = new Error(
        PluginClass === undefined
          ? 'Bundle has no default export'
          : 'Default export is not a constructor function'
      );
      const bundleError = new BundleEvaluationError(pluginId, error);
      this.setStatus(pluginId, 'error', manifest, bundleError.message);
      console.error(`[PluginLoader] Plugin "${pluginId}" has an invalid bundle:`, error.message);
      throw bundleError;
    }

    // Instantiate the plugin with the AppShim
    let instance: PluginInstance;
    try {
      const app = this.deps.appShimFactory(pluginId);
      const manifestData = this.toManifestData(manifest);
      // Obsidian instantiates plugins as `new Plugin(app, manifest)`. Passing
      // the manifest here (not just assigning it afterwards) is what makes it
      // visible to class-field initializers and constructor bodies, which is
      // where plugins commonly capture their own version.
      // The wiring (addCommand, registerView, ...) is applied inside the Plugin base
      // constructor, so a plugin that registers from its constructor or class fields works.
      let wiredDuringConstruction = false;
      instance = withPluginConstructionWiring(
        pluginId,
        (early) => {
          wiredDuringConstruction = true;
          this.deps.onPluginInstantiated?.(pluginId, early as PluginInstance);
        },
        () => new (PluginClass as new (app: IAppShim, manifest: PluginManifestData) => PluginInstance)(app, manifestData),
      );
      // Re-assert it: a subclass constructor that skips `super(app, manifest)`
      // (or a bundler shim that drops the second argument) would otherwise
      // leave the instance without one.
      instance.manifest = manifestData;
      // Register the instance into app.plugins so `app.plugins.getPlugin(id)`
      // resolves — plugins commonly look themselves (or each other) up this way
      // to reach `.settings` (e.g. Excalidraw does this during its own onload).
      (app as unknown as { registerPlugin?: (id: string, inst: PluginInstance) => void }).registerPlugin?.(pluginId, instance);
      // Call post-instantiation hook (e.g. to wire addCommand to CommandRegistry)
      // Skipped when the Plugin base constructor already wired it.
      if (this.deps.onPluginInstantiated && !wiredDuringConstruction) {
        this.deps.onPluginInstantiated(pluginId, instance);
      }
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      const bundleError = new BundleEvaluationError(pluginId, error);
      this.setStatus(pluginId, 'error', manifest, bundleError.message);
      console.error(`[PluginLoader] Plugin "${pluginId}" failed to instantiate:`, error);
      throw bundleError;
    }

    // Store the plugin record
    const record: PluginRecord = {
      instance,
      status: 'loaded',
      manifest,
    };
    this.plugins.set(pluginId, record);
    this.deps.onStatusChange(pluginId, 'loaded');

    return instance;
  }

  /**
   * Activate a loaded plugin by calling its onload() method.
   *
   * Wraps onload() in a Promise.race with a 10-second timeout.
   * If onload() throws or times out, the plugin is marked as error
   * and activation continues without affecting other plugins.
   *
   * @param pluginId - The plugin to activate
   * @throws LifecycleError if onload() times out or throws (after marking as error)
   */
  async activatePlugin(pluginId: string): Promise<void> {
    const running = this.activating.get(pluginId);
    if (running) return running;
    const started = this.activatePluginOnce(pluginId);
    this.activating.set(pluginId, started);
    try {
      await started;
    } finally {
      this.activating.delete(pluginId);
    }
  }

  private async activatePluginOnce(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) {
      throw new LifecycleError(pluginId, 'onload', 'Plugin not loaded');
    }

    if (record.status === 'active') {
      return; // Already active, no-op
    }

    try {
      // Force-inject scope onto the instance right before onload — a real Scope
      // so `app.keymap.pushScope(this.scope)` (the standard Obsidian pattern for
      // view/plugin-local hotkeys) actually participates in dispatch, not just a
      // crash-guard. Kanban also accesses this.scope.keys directly during onload.
      // Set unconditionally — some bundlers' class field initializers may have
      // overwritten it to undefined during construction.
      (record.instance as unknown as { scope: Scope }).scope = new Scope();

      // Obsidian's plugin.load() marks the Component loaded and then runs onload(); here onload() runs directly (the
      // loader needs its promise), so the flag has to be set explicitly. Otherwise `addChild` never loads a child.
      record.instance.__markLoadedByHost?.();

      // Scoped so createEl() calls made during onload — including everything
      // after an internal `await` inside an async onload(), not just its first
      // synchronous chunk (see withPluginContextAsync) — and, via captured
      // pluginId on registered listeners/deferred callbacks, afterward too
      // (see plugin-execution-context.ts) get tagged with this plugin's id.
      const onloadPromise = withPluginContextAsync(pluginId, async () => {
        try {
          // onLayoutReady() callbacks registered by the sync part of onload() run right after it returns.
          beginPluginOnload();
          let started: unknown;
          try {
            started = record.instance.onload();
          } catch (err) {
            endPluginOnload(true);
            throw err;
          }
          endPluginOnload();
          return await started;
        } catch (err) {
          // A known browser limit is reported once, with its consequence, where the status is set.
          if (browserLimitOf(err) === undefined) console.error(`[PluginLoader] Plugin "${pluginId}" onload() rejected:`, err);
          throw err;
        }
      });

      // Park a never-rejecting view of the running onload() so deactivatePlugin() can wait for it:
      // Excalidraw's async onload() sets `stylesManager` late, and its onunload() dereferences it.
      const settledOnload: Promise<void> = onloadPromise.then(() => {}, () => {});
      record.pendingOnload = settledOnload;
      void settledOnload.then(() => {
        if (record.pendingOnload === settledOnload) delete record.pendingOnload;
      });

      // LiveSync (and similar plugins) do `void this._startUp()` in onload — fire-and-forget.
      // Add a temporary unhandledrejection listener to catch any async errors during startup.
      const startupErrors: Error[] = [];
      const rejectionHandler = (event: PromiseRejectionEvent) => {
        startupErrors.push(event.reason instanceof Error ? event.reason : new Error(String(event.reason)));
        const unsupported = (event.reason as { slatebaseUnsupported?: unknown } | null)?.slatebaseUnsupported;
        if (typeof unsupported === 'string') {
          // A browser has no filesystem: the plugin did not handle the "file not found" its startup got (Terminal:
          // realpath of the temp folder). The notice for this call was already shown; say what stopped, once, and
          // claim the rejection so the browser does not add a second, unexplained "Uncaught (in promise)".
          event.preventDefault();
          console.error(`[PluginLoader] A startup step of "${pluginId}" stopped: it needs ${unsupported}, which does not exist in a browser, and the plugin does not handle the missing file. The features that depend on it will not work.`, event.reason);
          return;
        }
        console.error(`[PluginLoader] Unhandled rejection during "${pluginId}" startup:`, event.reason);
      };
      window.addEventListener('unhandledrejection', rejectionHandler);

      await Promise.race([
        onloadPromise,
        this.createTimeout(ONLOAD_TIMEOUT_MS, pluginId),
      ]);

      // Give async startup a moment to settle, then remove the listener
      await new Promise(resolve => setTimeout(resolve, 100));
      window.removeEventListener('unhandledrejection', rejectionHandler);

      // The plugin may have been unloaded while its asynchronous onload was
      // still pending (for example during a vault switch). Never resurrect it.
      if (this.plugins.get(pluginId) !== record || record.status === 'deactivated' || record.deactivating) {
        return;
      }

      record.status = 'active';
      this.deps.onStatusChange(pluginId, 'active');
      console.info(`[PluginLoader] Plugin "${pluginId}" activated`);
    } catch (err) {
      if (this.plugins.get(pluginId) !== record || record.status === 'deactivated' || record.deactivating) {
        return;
      }
      const detail = err instanceof Error ? err.message : String(err);
      const limit = browserLimitOf(err);
      const lifecycleError = new LifecycleError(pluginId, 'onload', detail, limit);
      record.status = 'error';
      this.deps.onStatusChange(pluginId, 'error', detail);
      if (limit !== undefined) {
        // The stub already warned and showed a notice; one line says what that means for the plugin.
        console.error(`[PluginLoader] Plugin "${pluginId}" does not start: onload() needs ${limit}, which a browser cannot provide. Status: error.`);
      } else {
        console.error(`[PluginLoader] Plugin "${pluginId}" failed during onload:`, err);
      }
      // Obsidian unloads a plugin whose onload() failed. Doing the same keeps children it already added from running
      // on behalf of a plugin reported as failed (they are loaded at once now that the plugin counts as loaded).
      try {
        (record.instance as { unload?: () => unknown }).unload?.();
      } catch {
        // A half-initialised plugin's onunload() may throw; the failure is already reported above.
      }
      throw lifecycleError;
    }
  }

  /**
   * Wait for a never-rejecting promise, at most ONUNLOAD_TIMEOUT_MS; `onTimeout` runs if the limit hits first.
   * Promise.race never cancels the loser, so the timer is cleared explicitly — otherwise a promise that
   * settled in time would still trigger `onTimeout` later.
   */
  private async waitBounded(work: Promise<void>, onTimeout: () => void): Promise<void> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      work,
      new Promise<void>(resolve => {
        timeoutId = setTimeout(() => {
          onTimeout();
          resolve();
        }, ONUNLOAD_TIMEOUT_MS);
      }),
    ]);
    if (timeoutId !== undefined) clearTimeout(timeoutId);
  }

  /**
   * Deactivate a plugin by calling its onunload() method and performing full cleanup.
   *
   * The cleanup is performed regardless of whether onunload() throws an exception.
   * Cleanup is delegated to the PluginSandbox's cleanup(pluginId) method.
   *
   * @param pluginId - The plugin to deactivate
   * @param notifyStatusChange - Whether to publish a persistent inactive status (false for runtime-only unloads)
   */
  async deactivatePlugin(pluginId: string, notifyStatusChange = true): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) {
      return; // Plugin not loaded, nothing to deactivate
    }

    // Tell a still-running activatePlugin() right away that this plugin is going away (see PluginRecord.deactivating).
    record.deactivating = true;

    // Unloading a plugin whose async onload() is still running calls onunload() on a half-built
    // instance (fields still undefined). Let onload() finish first — bounded, so a hung onload()
    // cannot block a vault switch.
    if (record.pendingOnload) {
      await this.waitBounded(record.pendingOnload, () => {
        console.warn(
          `[PluginLoader] Plugin "${pluginId}" onload() did not settle within ${ONUNLOAD_TIMEOUT_MS}ms before unload — unloading anyway`
        );
      });
    }

    // Late errors from the plugin's own fire-and-forget work are logged as warnings, not left uncaught.
    const endUnloadWindow = beginUnloadWindow(pluginId);

    // Prefer unload(): the Component/Plugin base class releases what it tracked
    // (registered cleanups, event refs, intervals, child components) and calls
    // onunload() itself. Calling onunload() directly would skip all of that.
    // Fall back for instances that only define onunload().
    const instance = record.instance as { unload?: () => unknown; onunload: () => unknown };
    try {
      if (typeof instance.unload === 'function') {
        // Component.unload() returns void but parks an async onunload() on the
        // instance for takePendingUnload() below (see async-lifecycle.ts).
        instance.unload();
      } else {
        containAsyncUnload(instance, pluginId, instance.onunload());
      }
    } catch (err) {
      console.error(
        `[PluginLoader] Plugin "${pluginId}" threw during onunload:`,
        err
      );
    }

    // A plugin that declared `async onunload()` is still tearing itself down
    // here. Wait for it — bounded, because a teardown that hangs must not
    // block a vault switch — so the sandbox cleanup below doesn't pull state
    // out from under work the plugin is still doing. Rejections are already
    // contained and logged by containAsyncUnload(); this never throws.
    const pendingUnload = takePendingUnload(instance);
    if (pendingUnload) {
      await this.waitBounded(pendingUnload, () => {
        console.warn(
          `[PluginLoader] Plugin "${pluginId}" async onunload() did not settle within ${ONUNLOAD_TIMEOUT_MS}ms — continuing cleanup`
        );
      });
    }

    // Full resource cleanup via sandbox — regardless of onunload exceptions
    try {
      this.deps.sandbox.cleanup(pluginId);
    } catch (err) {
      console.error(
        `[PluginLoader] Error during sandbox cleanup for plugin "${pluginId}":`,
        err
      );
    }

    // Remove from the shared plugins registry so a stale/unloaded instance
    // isn't returned by another plugin's `app.plugins.getPlugin(id)`.
    try {
      (window as unknown as { app?: { plugins?: { unregisterPlugin?: (id: string) => void } } })
        .app?.plugins?.unregisterPlugin?.(pluginId);
    } finally {
      // Always end the window, or a throw above would leave the listener swallowing app TypeErrors for good.
      endUnloadWindow();
    }
    record.status = 'deactivated';
    if (notifyStatusChange) {
      this.deps.onStatusChange(pluginId, 'deactivated');
    }
    console.info(`[PluginLoader] Plugin "${pluginId}" deactivated`);
  }

  /**
   * Deactivate and remove a plugin instance from the loader.
   * A later enable therefore evaluates the current bundle and creates a fresh instance.
   *
   * @param pluginId - The plugin to unload
   * @param notifyStatusChange - Whether to publish a persistent inactive status
   */
  async unloadPlugin(pluginId: string, notifyStatusChange = true): Promise<void> {
    if (!this.plugins.has(pluginId)) {
      return;
    }
    await this.deactivatePlugin(pluginId, notifyStatusChange);
    this.plugins.delete(pluginId);
  }

  /**
   * Uninstall a plugin completely — deactivates it if active and removes from internal state.
   *
   * @param pluginId - The plugin to uninstall
   */
  async uninstallPlugin(pluginId: string): Promise<void> {
    const record = this.plugins.get(pluginId);
    if (!record) {
      return;
    }

    // Deactivate if still active
    if (record.status === 'active') {
      await this.deactivatePlugin(pluginId);
    }

    // Remove from internal state
    this.plugins.delete(pluginId);
  }

  /**
   * Get all loaded plugin instances.
   *
   * @returns Map of pluginId to PluginInstance for all tracked plugins
   */
  getPlugins(): Map<string, PluginInstance> {
    const result = new Map<string, PluginInstance>();
    for (const [id, record] of this.plugins) {
      result.set(id, record.instance);
    }
    return result;
  }

  /**
   * Get a specific plugin instance by ID.
   *
   * @param pluginId - The plugin ID to look up
   * @returns The PluginInstance or undefined if not found
   */
  getPlugin(pluginId: string): PluginInstance | undefined {
    return this.plugins.get(pluginId)?.instance;
  }

  /**
   * Get the internal status of a plugin.
   *
   * @param pluginId - The plugin to check
   * @returns The PluginLoaderStatus or undefined if plugin not tracked
   */
  getStatus(pluginId: string): PluginLoaderStatus | undefined {
    return this.plugins.get(pluginId)?.status;
  }

  /**
   * Get the full internal plugin record (for testing/inspection).
   *
   * @param pluginId - The plugin to look up
   * @returns The PluginRecord or undefined
   */
  getRecord(pluginId: string): PluginRecord | undefined {
    return this.plugins.get(pluginId);
  }

  /**
   * Load all active plugins in registration order.
   *
   * This method is called at startup. Plugins that fail to load or activate
   * are marked as error, and the loader continues with remaining plugins.
   *
   * Designed to be called after First Contentful Paint to avoid delaying
   * the initial page render.
   *
   * @param pluginsToLoad - Array of { pluginId, bundle, manifest } in registration order
   */
  async loadAllActive(
    pluginsToLoad: Array<{ pluginId: string; bundle: string; manifest: PluginManifest }>
  ): Promise<void> {
    for (const { pluginId, bundle, manifest } of pluginsToLoad) {
      try {
        await this.loadPlugin(pluginId, bundle, manifest);
        await this.activatePlugin(pluginId);
      } catch (err) {
        // A known browser limit was already reported in one line by activatePluginOnce().
        if (err instanceof LifecycleError && err.unsupported !== undefined) continue;
        // Mark as error, log, continue with remaining plugins
        console.error(
          `[PluginLoader] Failed to load/activate plugin "${pluginId}":`,
          err
        );
        // Status is already set to 'error' by loadPlugin or activatePlugin
      }
    }
  }

  // ─── Private Helpers ───────────────────────────────────────────────────────────

  /**
   * Evaluate a plugin bundle string as an ES module.
   *
   * Uses the injected bundleEvaluator if provided (e.g. for testing),
   * otherwise falls back to Blob URL + dynamic import() (browser context).
   *
   * @param bundle - The JavaScript source code
   * @returns The imported module object
   */
  private async evaluateBundle(bundle: string, pluginId: string): Promise<Record<string, unknown>> {
    if (this.deps.bundleEvaluator) {
      return this.deps.bundleEvaluator(bundle);
    }

    // A bundle that calls brotliDecompressSync needs the WASM decoder ready before it runs,
    // because that call is synchronous. Other plugins never load it.
    if (bundleUsesBrotli(bundle)) await loadBrotliDecoder();

    // Default: browser-based evaluation via Blob URL + dynamic import()
    // Obsidian plugin bundles are CJS format (esbuild output) with require('obsidian').
    // We wrap the bundle in a CJS-to-ESM adapter that provides require() and module.exports.
    (window as unknown as { __slatebaseScopedCmView?: unknown }).__slatebaseScopedCmView = getScopedCmView;
    (window as unknown as { __slatebaseUnsupportedNotice?: unknown }).__slatebaseUnsupportedNotice = notifyUnsupportedFeature;
    (window as unknown as { __slatebaseProcessPlatform?: string }).__slatebaseProcessPlatform = hostProcessPlatform();
    (window as unknown as { __slatebaseCurrentPluginId?: unknown }).__slatebaseCurrentPluginId = getCallingPluginId;
    const wrappedBundle = `
var __slatebasePluginId = ${JSON.stringify(pluginId)};
// One process object for the whole page, as in Obsidian desktop (an Electron renderer where process is a
// global). A bundle can only see it through globalThis.process, and some plugins install their own
// polyfill when it is missing (consistent-attachments-and-links sets platform 'android'), which then
// leaks to every other plugin. Publishing ours first makes those polyfills stand down (they test
// process.versions.node).
var process = window.process;
if (!process) {
  // type: 'renderer' matters, not just cosmetic — real Obsidian desktop *is* an
  // Electron renderer process, and libraries bundled into plugins (e.g. obsidian-git's
  // vendored js-sha256) use \`process.type !== 'renderer'\` as their "genuine Node.js
  // main process" detection heuristic to pick a fast path that assumes real Node
  // builtins (Buffer, crypto). Without this, they wrongly take that path here — where
  // esbuild has already tree-shaken the underlying require('buffer')/require('crypto')
  // calls down to empty stubs at plugin-build time — and crash on the undefined result
  // (e.g. "Cannot read properties of undefined (reading 'from')") instead of falling
  // back to their universal/browser-safe implementation.
  process = { platform: window.__slatebaseProcessPlatform || 'linux', env: {}, version: 'v22.0.0', versions: { node: '22.0.0' }, type: 'renderer', argv: [], execPath: '/usr/bin/node', cwd: function() { return '/'; } };
  // Real Node's process is an EventEmitter and plugins register 'exit'/'uncaughtException' handlers on it
  // (Terminal calls process.addListener). The events never fire here (there is no process to exit), but
  // registering, removing and emit() behave like EventEmitter so such plugins start.
  (function(proc) {
    var listeners = {};
    function list(name) { return listeners[name] || (listeners[name] = []); }
    proc.on = proc.addListener = function(name, fn) { list(name).push({ fn: fn, once: false }); return proc; };
    proc.prependListener = function(name, fn) { list(name).unshift({ fn: fn, once: false }); return proc; };
    proc.once = function(name, fn) { list(name).push({ fn: fn, once: true }); return proc; };
    proc.off = proc.removeListener = function(name, fn) {
      var l = list(name);
      for (var i = l.length - 1; i >= 0; i--) { if (l[i].fn === fn) { l.splice(i, 1); break; } }
      return proc;
    };
    proc.removeAllListeners = function(name) { if (name === undefined) listeners = {}; else delete listeners[name]; return proc; };
    proc.emit = function(name) {
      var args = Array.prototype.slice.call(arguments, 1);
      var l = list(name).slice();
      for (var i = 0; i < l.length; i++) {
        if (l[i].once) proc.removeListener(name, l[i].fn);
        l[i].fn.apply(proc, args);
      }
      return l.length > 0;
    };
    proc.listeners = function(name) { return list(name).map(function(e) { return e.fn; }); };
    proc.listenerCount = function(name) { return list(name).length; };
  })(process);
  window.process = process;
}
// Emscripten output (sql.js in make-md) takes its Node branch because process.versions.node
// is set, and then reads __dirname and process.argv.length at module load. Plugins that
// embed their wasm (wasmBinary) never touch fs, so inert values are enough.
if (typeof __dirname === 'undefined') {
  var __dirname = '/';
}
if (typeof __filename === 'undefined') {
  var __filename = '/main.js';
}
if (typeof global === 'undefined') {
  var global = window;
}
if (typeof Buffer === 'undefined') {
  var Buffer = window.Buffer;
}
if (!window.__slatebaseOriginalFetch) {
  window.__slatebaseOriginalFetch = window.fetch.bind(window);
}
if (!window.__slatebaseProxyWarned) {
  window.__slatebaseProxyWarned = new Set();
}
if (!window.__slatebaseProxyFetch) {
  const __originalFetch = window.__slatebaseOriginalFetch;
  const __slatebaseCsrf = () => window.__slatebaseCsrfToken || '';
  function __isCrossOrigin(url) {
    try { return new URL(url, window.location.origin).origin !== window.location.origin; }
    catch { return false; }
  }
  async function __proxyFetch(url, method, headers, body, contentType) {
    const r = await __originalFetch('/api/v1/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': __slatebaseCsrf() },
      body: JSON.stringify({ url, method: method || 'GET', headers, body: typeof body === 'string' ? body : undefined, contentType })
    });
    const data = await r.json();
    const respStatus = data.status || 200;
    if (respStatus >= 400) {
      const warnKey = method + ' ' + url + ' ' + respStatus;
      if (!window.__slatebaseProxyWarned.has(warnKey)) {
        window.__slatebaseProxyWarned.add(warnKey);
        console.warn('[ProxyFetch] Proxied request failed:', method, url, 'status:', respStatus);
      }
    }
    if (!r.ok) {
      return new Response(JSON.stringify({ error: data.message || 'Proxy error' }), {
        status: respStatus,
        statusText: respStatus.toString(),
        headers: { 'Content-Type': 'application/json' }
      });
    }
    let respBody = null;
    const respHeaders = new Headers(data.headers || {});
    if (data.text !== undefined) { respBody = data.text; }
    else if (data.arrayBuffer) { const bin = atob(data.arrayBuffer); const bytes = new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) bytes[i]=bin.charCodeAt(i); respBody = bytes.buffer; }
    return new Response(respBody, { status: respStatus, statusText: respStatus.toString(), headers: respHeaders });
  }
  window.__slatebaseProxyFetch = function(input, init) {
    const url = typeof input === 'string' ? input : (input instanceof URL ? input.href : (input instanceof Request ? input.url : ''));
    if (url && __isCrossOrigin(url)) {
      // Merge init from Request object if input is a Request
      var effectiveInit = init || {};
      if (input instanceof Request) {
        if (!effectiveInit.method) effectiveInit.method = input.method;
        if (!effectiveInit.headers) {
          var rh = {};
          input.headers.forEach(function(v,k){ rh[k]=v; });
          effectiveInit.headers = rh;
        }
        if (!effectiveInit.body && input.body) {
          // Request body is a ReadableStream — read it
          return input.text().then(function(text) {
            effectiveInit.body = text;
            return window.__slatebaseProxyFetch(url, effectiveInit);
          });
        }
      }
      const method = (effectiveInit.method) ? effectiveInit.method.toUpperCase() : 'GET';
      const headers = {};
      if (effectiveInit.headers) {
        if (effectiveInit.headers instanceof Headers) { effectiveInit.headers.forEach(function(v,k){ headers[k]=v; }); }
        else if (typeof effectiveInit.headers === 'object') { Object.assign(headers, effectiveInit.headers); }
      }
      let body = undefined;
      if (effectiveInit.body != null) {
        if (typeof effectiveInit.body === 'string') { body = effectiveInit.body; }
        else if (effectiveInit.body instanceof ArrayBuffer) { body = btoa(String.fromCharCode.apply(null, new Uint8Array(effectiveInit.body))); }
        else if (effectiveInit.body instanceof Uint8Array) { body = btoa(String.fromCharCode.apply(null, effectiveInit.body)); }
        else if (effectiveInit.body instanceof Blob) {
          return effectiveInit.body.text().then(function(text) {
            const ct2 = headers['Content-Type'] || headers['content-type'] || undefined;
            return __proxyFetch(url, method, headers, text, ct2);
          });
        }
        else { body = String(effectiveInit.body); }
      }
      const ct = headers['Content-Type'] || headers['content-type'] || undefined;
      return __proxyFetch(url, method, headers, body, ct);
    }
    return __originalFetch(input, init);
  };
}
window.fetch = window.__slatebaseProxyFetch;
if (!window.__slatebaseXHRPatched) {
  window.__slatebaseXHRPatched = true;
  var __OriginalXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function() {
    var xhr = new __OriginalXHR();
    var _url = '';
    var _method = 'GET';
    var _headers = {};
    var _async = true;
    var _origOpen = xhr.open.bind(xhr);
    var _origSend = xhr.send.bind(xhr);
    var _origSetHeader = xhr.setRequestHeader.bind(xhr);
    xhr.open = function(method, url, async) {
      _method = method;
      _url = typeof url === 'string' ? url : String(url);
      _async = async !== false;
      if (!__isCrossOrigin(_url)) {
        _origOpen.apply(xhr, arguments);
      }
    };
    xhr.setRequestHeader = function(name, value) {
      _headers[name] = value;
      if (!__isCrossOrigin(_url)) {
        _origSetHeader(name, value);
      }
    };
    xhr.send = function(body) {
      if (!__isCrossOrigin(_url)) {
        _origSend(body);
        return;
      }
      var bodyStr = (body && typeof body === 'string') ? body : undefined;
      var ct = _headers['Content-Type'] || _headers['content-type'] || undefined;
      __proxyFetch(_url, _method, _headers, bodyStr, ct).then(function(response) {
        Object.defineProperty(xhr, 'status', { value: response.status, writable: false, configurable: true });
        Object.defineProperty(xhr, 'statusText', { value: response.statusText || '', writable: false, configurable: true });
        Object.defineProperty(xhr, 'readyState', { value: 4, writable: false, configurable: true });
        response.text().then(function(text) {
          Object.defineProperty(xhr, 'responseText', { value: text, writable: false, configurable: true });
          Object.defineProperty(xhr, 'response', { value: text, writable: false, configurable: true });
          var headerLines = [];
          response.headers.forEach(function(v,k){ headerLines.push(k + ': ' + v); });
          Object.defineProperty(xhr, 'getAllResponseHeaders', { value: function(){ return headerLines.join('\\r\\n'); }, configurable: true });
          Object.defineProperty(xhr, 'getResponseHeader', { value: function(name){ var l = name.toLowerCase(); for(var i=0;i<headerLines.length;i++){ if(headerLines[i].toLowerCase().startsWith(l+':')) return headerLines[i].split(': ').slice(1).join(': '); } return null; }, configurable: true });
          if (xhr.onreadystatechange) xhr.onreadystatechange(new Event('readystatechange'));
          xhr.dispatchEvent(new Event('readystatechange'));
          var loadEvt = new ProgressEvent('load');
          if (xhr.onload) xhr.onload(loadEvt);
          xhr.dispatchEvent(loadEvt);
          var loadendEvt = new ProgressEvent('loadend');
          if (xhr.onloadend) xhr.onloadend(loadendEvt);
          xhr.dispatchEvent(loadendEvt);
        });
      }).catch(function(err) {
        console.error('[ProxyXHR] Error', _method, _url, err);
        Object.defineProperty(xhr, 'readyState', { value: 4, writable: false, configurable: true });
        var errEvt = new ProgressEvent('error');
        if (xhr.onerror) xhr.onerror(errEvt);
        xhr.dispatchEvent(errEvt);
      });
    };
    return xhr;
  };
  window.XMLHttpRequest.prototype = __OriginalXHR.prototype;
  window.XMLHttpRequest.UNSENT = 0;
  window.XMLHttpRequest.OPENED = 1;
  window.XMLHttpRequest.HEADERS_RECEIVED = 2;
  window.XMLHttpRequest.LOADING = 3;
  window.XMLHttpRequest.DONE = 4;
}
const module = { exports: {} };
const exports = module.exports;
const __requireWarnedModules = new Set();
const __requireStubGapsWarned = new Set();
// The console warning alone leaves the user wondering why nothing happens, so every
// "this will not work in a browser" stub also reports once per feature on screen.
// Each stub is created inside one plugin's require(), so it names that plugin from a closure
// (owner). The plugin running "right now" cannot be used for this: activations overlap, and an
// ambient context held across an await names whichever plugin started first. Only window.require
// is one function shared by all plugins; there the ambient plugin is the best information left,
// and null (unknown) is reported as such instead of guessing the plugin that installed it.
var __ownIdOrNull = typeof __slatebasePluginId !== 'undefined' ? __slatebasePluginId : null;
var __requireOwner = __ownIdOrNull;
function __ownerLabel(owner) { return owner || 'unknown plugin'; }
function __notifyUnsupported(feature, owner) {
  if (typeof window.__slatebaseUnsupportedNotice !== 'function' || !owner) return;
  window.__slatebaseUnsupportedNotice(owner, String(feature).replace('::', '.'));
}
// A plain {} for an unrecognized require() target is a crash trap: the first
// method call a plugin makes on it (e.g. require('fs').readFileSync(...))
// throws an uncaught TypeError, unlike every other unimplemented API in this
// app which is Proxy-protected and safely no-ops. This wraps the stub the
// same way, so an unavailable module degrades like everything else instead
// of being the one way a plugin can crash outright.
function __unknownModuleStub(id) {
  var owner = __requireOwner;
  return new Proxy({}, {
    get: function(target, prop) {
      if (typeof prop === 'symbol' || prop === 'then' || prop === '__esModule') return target[prop];
      var key = id + '::' + String(prop);
      if (!__requireStubGapsWarned.has(key)) {
        __requireStubGapsWarned.add(key);
        console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" accessed "' + String(prop) + '" on unavailable module "' + id + '" — returning a no-op. Plugin features depending on this module will not work.');
        __notifyUnsupported(key, owner);
      }
      return function() { return undefined; };
    }
  });
}
// A browser has no filesystem. Returning undefined from a read makes plugins crash in their
// own parsing (JSON.parse(undefined)) before their "if (e.code !== 'ENOENT') throw e" can
// help. Reads fail like a missing file does in Node, so existing fallbacks run. Writes and other
// changes are not listed here: they keep the generic stub (warning, returns undefined), so a
// plugin that writes a cache file at startup does not start to throw.
function __fsStub(id) {
  var owner = __requireOwner;
  function enoent(name, args) {
    var p = args && args.length > 0 ? String(args[0]) : '';
    var key = id + '::' + name;
    if (!__requireWarnedModules.has(key)) { __requireWarnedModules.add(key); console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" calls "' + id + '.' + name + '" — browsers have no filesystem, so it reports "file not found". Plugin features depending on local files will not work.'); __notifyUnsupported(key, owner); }
    var err = new Error("ENOENT: no such file or directory, " + name + " '" + p + "'");
    err.code = 'ENOENT';
    err.errno = -2;
    err.syscall = name;
    err.path = p;
    // Lets the loader tell this failure from a plugin bug when a plugin leaves it unhandled (see startup rejection handler).
    err.slatebaseUnsupported = id + '.' + name;
    return err;
  }
  var stub = {};
  ['readFile', 'readdir', 'stat', 'lstat', 'realpath', 'readlink', 'access', 'open', 'opendir'].forEach(function(name) {
    stub[name + 'Sync'] = function() { throw enoent(name, arguments); };
    stub[name] = function() {
      var args = arguments;
      var err = enoent(name, args);
      var cb = args.length > 0 ? args[args.length - 1] : undefined;
      if (typeof cb === 'function') { setTimeout(function() { cb(err); }, 0); return undefined; }
      return Promise.reject(err);
    };
  });
  stub.existsSync = function() { return false; };
  stub.exists = function(p, cb) { if (typeof cb === 'function') setTimeout(function() { cb(false); }, 0); };
  stub.promises = {};
  Object.keys(stub).forEach(function(k) {
    if (k.slice(-4) !== 'Sync' && k !== 'exists' && k !== 'promises' && k !== 'existsSync') {
      stub.promises[k] = function() { return Promise.reject(enoent(k, arguments)); };
    }
  });
  // Node's fs.constants on Linux (read at module load, e.g. tmp-promise uses O_CREAT | O_EXCL | O_RDWR).
  // Plain numbers grant no capability; the operations that would use them still fail visibly above.
  var fsConstants = {
    UV_FS_SYMLINK_DIR: 1, UV_FS_SYMLINK_JUNCTION: 2, O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2,
    UV_DIRENT_UNKNOWN: 0, UV_DIRENT_FILE: 1, UV_DIRENT_DIR: 2, UV_DIRENT_LINK: 3, UV_DIRENT_FIFO: 4,
    UV_DIRENT_SOCKET: 5, UV_DIRENT_CHAR: 6, UV_DIRENT_BLOCK: 7,
    S_IFMT: 61440, S_IFREG: 32768, S_IFDIR: 16384, S_IFCHR: 8192, S_IFBLK: 24576, S_IFIFO: 4096,
    S_IFLNK: 40960, S_IFSOCK: 49152, O_CREAT: 64, O_EXCL: 128, UV_FS_O_FILEMAP: 0, O_NOCTTY: 256,
    O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536, O_NOATIME: 262144, O_NOFOLLOW: 131072,
    O_SYNC: 1052672, O_DSYNC: 4096, O_DIRECT: 16384, O_NONBLOCK: 2048,
    S_IRWXU: 448, S_IRUSR: 256, S_IWUSR: 128, S_IXUSR: 64, S_IRWXG: 56, S_IRGRP: 32, S_IWGRP: 16,
    S_IXGRP: 8, S_IRWXO: 7, S_IROTH: 4, S_IWOTH: 2, S_IXOTH: 1,
    F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
    UV_FS_COPYFILE_EXCL: 1, COPYFILE_EXCL: 1, UV_FS_COPYFILE_FICLONE: 2, COPYFILE_FICLONE: 2,
    UV_FS_COPYFILE_FICLONE_FORCE: 4, COPYFILE_FICLONE_FORCE: 4
  };
  stub.constants = fsConstants;
  stub.promises.constants = fsConstants;
  stub.F_OK = 0; stub.R_OK = 4; stub.W_OK = 2; stub.X_OK = 1;
  // Plugins feature-detect the real filesystem with typeof fs.promises.link === 'function' (TaskNotes) and then
  // build native paths from adapter.getBasePath(). A truthy no-op for every unknown name made them take the
  // native route in a browser. Only the common write operations stay no-ops (see above); names that exist
  // only on a real filesystem (link, symlink, chmod, ...) are absent, as on a platform without Node.
  var writeOps = /^(write|append|mkdir|mkdtemp|rm|rmdir|unlink|rename|copy|cp|truncate|utimes|watch|create)/;
  function withFallback(target) {
    return new Proxy(target, {
      get: function(t, prop) {
        if (typeof prop === 'symbol' || prop === 'then' || prop in t) return t[prop];
        if (!writeOps.test(String(prop))) return undefined;
        return __unknownModuleStub(id)[prop];
      }
    });
  }
  stub.promises = withFallback(stub.promises);
  return withFallback(stub);
}
function __netStub(id) {
  var owner = __requireOwner;
  function warnOnce(what) {
    var key = id + '::' + what;
    if (__requireWarnedModules.has(key)) return;
    __requireWarnedModules.add(key);
    console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" uses "' + id + '.' + what + '" — browsers cannot open ports or make raw HTTP calls. This plugin feature will NOT work (local server / API stays inactive).');
    __notifyUnsupported(id + '.' + what, owner);
  }
  function inertServer() {
    warnOnce('createServer');
    var s = { listening: false };
    s.on = s.once = s.off = s.removeListener = function() { return s; };
    s.listen = function() { warnOnce('listen'); return s; };
    s.close = function(cb) { if (typeof cb === 'function') cb(); return s; };
    s.address = function() { return null; };
    return s;
  }
  function unsupported(name) {
    return function() { warnOnce(name); throw new Error('[PluginLoader] ' + id + '.' + name + ' is not available in the browser'); };
  }
  return {
    createServer: inertServer,
    request: unsupported('request'),
    get: unsupported('get'),
    Agent: function Agent() {},
    globalAgent: {},
    STATUS_CODES: {},
    METHODS: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']
  };
}
// A browser cannot start programs. The generic stub returned undefined and never called the callback, so a
// plugin that awaits exec() (Thino reads the machine id this way in onload) waited forever and ran into the
// 60 s onload timeout. Node reports a command that cannot start through the callback / an 'error' event / a
// throw, so every entry point does the same, at once, with a message that names the cause.
function __childProcessStub(id) {
  var owner = __requireOwner;
  function failure(name, command) {
    var key = id + '::' + name;
    if (!__requireWarnedModules.has(key)) {
      __requireWarnedModules.add(key);
      console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" calls "' + id + '.' + name + '" — browsers cannot start programs. The call fails like a command that could not be started; plugin features depending on it will NOT work.');
      __notifyUnsupported(key, owner);
    }
    var err = new Error('[PluginLoader] ' + id + '.' + name + ' is not available in the browser: cannot run "' + String(command) + '"');
    err.code = 'ENOSYS';
    err.syscall = 'spawn ' + String(command);
    err.cmd = String(command);
    // Lets the loader tell this known browser limit from a plugin bug (one console line instead of several stacks).
    err.slatebaseUnsupported = id + '.' + name;
    return err;
  }
  function emitter() {
    var handlers = {};
    var e = {};
    e.on = e.addListener = e.once = function(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); return e; };
    e.off = e.removeListener = function(ev, fn) { handlers[ev] = (handlers[ev] || []).filter(function(h) { return h !== fn; }); return e; };
    e.removeAllListeners = function() { handlers = {}; return e; };
    e.emit = function(ev) {
      var args = Array.prototype.slice.call(arguments, 1);
      (handlers[ev] || []).slice().forEach(function(h) { h.apply(null, args); });
      return (handlers[ev] || []).length > 0;
    };
    return e;
  }
  function child(err, reportsAsError) {
    var c = emitter();
    c.stdout = emitter();
    c.stderr = emitter();
    c.stdin = { write: function() { return false; }, end: function() {}, on: function() {} };
    c.pid = undefined;
    c.kill = function() { return false; };
    c.ref = c.unref = function() {};
    setTimeout(function() {
      if (reportsAsError) { c.emit('error', err); }
      else { c.emit('exit', 127, null); c.emit('close', 127, null); }
    }, 0);
    return c;
  }
  // exec(cmd[, opts][, cb]) / execFile(file[, args][, opts][, cb]): the callback is the last function argument.
  function withCallback(name) {
    return function(command) {
      var args = arguments;
      var cb = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
      var err = failure(name, command);
      var c = child(err, false);
      if (cb) setTimeout(function() { cb(err, '', ''); }, 0);
      return c;
    };
  }
  function sync(name) {
    return function(command) { throw failure(name, command); };
  }
  return {
    exec: withCallback('exec'),
    execFile: withCallback('execFile'),
    spawn: function(command) { return child(failure('spawn', command), true); },
    fork: function(modulePath) { return child(failure('fork', modulePath), true); },
    execSync: sync('execSync'),
    execFileSync: sync('execFileSync'),
    spawnSync: function(command) {
      return { error: failure('spawnSync', command), status: null, signal: null, pid: 0, output: null, stdout: '', stderr: '' };
    }
  };
}
function __electronStub(id) {
  var owner = __requireOwner;
  // Electron's clipboard is synchronous; navigator.clipboard is async. Writes go through
  // the async API, reads cannot be served and return an empty string (with a warning).
  function warnOnce(what, msg) {
    var key = id + '::' + what;
    if (__requireWarnedModules.has(key)) return;
    __requireWarnedModules.add(key);
    console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" calls "' + id + '.' + what + '" — ' + msg);
    // Nested paths (shell.openExternal) would toast once per level: report the first level only.
    if (what.indexOf('.') < 0 || what.indexOf('clipboard.') === 0) __notifyUnsupported(id + '.' + what, owner);
  }
  function write(name) {
    return function(text) {
      var c = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (!c || typeof c.writeText !== 'function') { warnOnce('clipboard.' + name, 'the browser clipboard is not available here. Nothing was copied.'); return; }
      c.writeText(String(text)).catch(function(err) { console.warn('[PluginLoader] Writing to the clipboard failed: ' + (err && err.message ? err.message : err)); });
    };
  }
  function read(name) {
    return function() {
      warnOnce('clipboard.' + name, 'browsers cannot read the clipboard synchronously. It returns an empty string, so pasting from the clipboard in this plugin will NOT work.');
      return '';
    };
  }
  // Electron's readImage() returns a NativeImage, never a string. An empty one has the same
  // shape, so plugins taking the "no image on the clipboard" branch keep working.
  function emptyImage() {
    var img = {
      isEmpty: function() { return true; },
      getSize: function() { return { width: 0, height: 0 }; },
      getAspectRatio: function() { return 1; },
      toPNG: function() { return new Uint8Array(0); },
      toJPEG: function() { return new Uint8Array(0); },
      toBitmap: function() { return new Uint8Array(0); },
      toDataURL: function() { return ''; },
      resize: function() { return img; },
      crop: function() { return img; }
    };
    return img;
  }
  function readImage() {
    warnOnce('clipboard.readImage', 'browsers cannot read the clipboard synchronously. It returns an empty image, so pasting images from the clipboard in this plugin will NOT work.');
    return emptyImage();
  }
  var clipboard = { readText: read('readText'), readHTML: read('readHTML'), readImage: readImage, writeText: write('writeText'), writeHTML: write('writeHTML') };
  // Everything else (shell, ipcRenderer, remote, ...) is a callable no-op at ANY depth, so
  // electron.shell.openExternal(url) does not crash on the second level.
  function deepNoop(path) {
    return new Proxy(function() {}, {
      get: function(target, prop) {
        if (typeof prop === 'symbol' || prop === 'then' || prop === '__esModule') return target[prop];
        warnOnce(path + '.' + String(prop), 'Electron APIs are not available in the browser. Plugin features depending on them will not work.');
        return deepNoop(path + '.' + String(prop));
      },
      apply: function() { return undefined; }
    });
  }
  return new Proxy({ clipboard: clipboard }, {
    get: function(target, prop) {
      if (prop in target) return target[prop];
      // __esModule is the interop probe every bundler's require wrapper reads (__toESM,
      // __importDefault); it asks about the module's shape and uses no Electron function.
      if (typeof prop === 'symbol' || prop === 'then' || prop === '__esModule') return undefined;
      warnOnce(String(prop), 'Electron APIs are not available in the browser. Plugin features depending on them will not work.');
      return deepNoop(String(prop));
    }
  });
}
function __zlibStub(id) {
  var owner = __requireOwner;
  function unsupported(name) {
    return function() {
      var key = id + '::' + name;
      if (!__requireWarnedModules.has(key)) { __requireWarnedModules.add(key); console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" calls "' + id + '.' + name + '" — compression is not available synchronously in the browser. This plugin feature will NOT work.'); __notifyUnsupported(key, owner); }
      throw new Error('[PluginLoader] ' + id + '.' + name + ' is not available in the browser');
    };
  }
  var names = ['brotliCompressSync', 'gzipSync', 'gunzipSync', 'deflateSync', 'inflateSync', 'inflateRawSync', 'deflateRawSync', 'unzipSync', 'brotliCompress', 'gzip', 'gunzip', 'deflate', 'inflate', 'unzip'];
  var out = {};
  names.forEach(function(n) { out[n] = unsupported(n); });
  // Brotli decompression works when the lazy WASM decoder was loaded before evaluation.
  function brotliSync(input) {
    var d = window.__slatebaseBrotli;
    if (!d) return unsupported('brotliDecompressSync')();
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    var res = d.decompress(u8);
    return window.Buffer ? window.Buffer.from(res) : res;
  }
  out.brotliDecompressSync = brotliSync;
  out.brotliDecompress = function(input, opts, cb) {
    if (typeof opts === 'function') cb = opts;
    try { var r = brotliSync(input); setTimeout(function() { cb(null, r); }, 0); }
    catch (e) { setTimeout(function() { cb(e); }, 0); }
  };
  return out;
}
function __urlStub() {
  return {
    URL: window.URL,
    URLSearchParams: window.URLSearchParams,
    fileURLToPath: function(u) {
      var href = typeof u === 'string' ? u : String(u && u.href !== undefined ? u.href : u);
      if (href.indexOf('file://') !== 0) throw new TypeError('The URL must be of scheme file');
      return decodeURIComponent(new URL(href).pathname);
    },
    pathToFileURL: function(p) {
      var abs = String(p).charAt(0) === '/' ? String(p) : '/' + String(p);
      return new URL('file://' + abs.split('/').map(encodeURIComponent).join('/'));
    }
  };
}
function __osStub() {
  return {
    EOL: '\\n',
    platform: function() { return 'linux'; },
    type: function() { return 'Linux'; },
    arch: function() { return 'x64'; },
    release: function() { return ''; },
    homedir: function() { return '/'; },
    tmpdir: function() { return '/tmp'; },
    hostname: function() { return 'localhost'; },
    cpus: function() { return []; },
    totalmem: function() { return 0; },
    freemem: function() { return 0; },
    endianness: function() { return 'LE'; },
    // Plugins index os.constants.errno / .signals at module load (terminal); empty maps are a clean miss.
    constants: { errno: {}, signals: {}, priority: {} }
  };
}
// Browser versions of the util members plugins use at module load or for plain helpers; the process-bound ones
// (parseArgs, getSystemErrorName, ...) are left out, so a plugin using them still gets the unknown-member miss.
function __utilStub() {
  function promisify(fn) {
    if (typeof fn !== 'function') throw new TypeError('The "original" argument must be of type function');
    return function() {
      var self = this;
      var args = Array.prototype.slice.call(arguments);
      return new Promise(function(resolve, reject) {
        args.push(function(err, value) { if (err) reject(err); else resolve(value); });
        fn.apply(self, args);
      });
    };
  }
  function inspect(value) {
    if (typeof value === 'string') return "'" + value + "'";
    if (typeof value === 'function') return '[Function: ' + (value.name || 'anonymous') + ']';
    if (typeof value === 'undefined') return 'undefined';
    try { return JSON.stringify(value, function(_k, v) { return typeof v === 'bigint' ? v.toString() + 'n' : v; }); } catch (e) { return String(value); }
  }
  function format(fmt) {
    var args = Array.prototype.slice.call(arguments, 1);
    if (typeof fmt !== 'string') return [fmt].concat(args).map(function(a) { return typeof a === 'string' ? a : inspect(a); }).join(' ');
    var i = 0;
    var out = fmt.replace(/%[sdifjoO%]/g, function(m) {
      if (m === '%%') return '%';
      if (i >= args.length) return m;
      var a = args[i++];
      if (m === '%s') return typeof a === 'string' ? a : inspect(a);
      if (m === '%d' || m === '%i') return String(m === '%i' ? parseInt(a, 10) : Number(a));
      if (m === '%f') return String(parseFloat(a));
      return inspect(a);
    });
    for (; i < args.length; i++) out += ' ' + (typeof args[i] === 'string' ? args[i] : inspect(args[i]));
    return out;
  }
  return {
    promisify: promisify,
    inspect: inspect,
    format: format,
    inherits: function(ctor, superCtor) { Object.setPrototypeOf(ctor.prototype, superCtor.prototype); Object.setPrototypeOf(ctor, superCtor); },
    deprecate: function(fn) { return fn; },
    isDeepStrictEqual: function(a, b) { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } },
    TextEncoder: window.TextEncoder,
    TextDecoder: window.TextDecoder,
    types: {
      isPromise: function(v) { return !!v && typeof v.then === 'function'; },
      isRegExp: function(v) { return v instanceof RegExp; },
      isDate: function(v) { return v instanceof Date; }
    }
  };
}
function __cryptoStub(id) {
  var owner = __requireOwner;
  var wc = window.crypto;
  function bytes(n) { var a = new Uint8Array(n); wc.getRandomValues(a); return window.Buffer ? window.Buffer.from(a) : a; }
  function unsupported(name) {
    return function() {
      var key = id + '::' + name;
      if (!__requireWarnedModules.has(key)) { __requireWarnedModules.add(key); console.warn('[PluginLoader] Plugin "' + __ownerLabel(owner) + '" calls "' + id + '.' + name + '" — only randomBytes, randomUUID, randomInt and getRandomValues exist in the browser. This plugin feature will NOT work.'); __notifyUnsupported(key, owner); }
      throw new Error('[PluginLoader] ' + id + '.' + name + ' is not available in the browser');
    };
  }
  return {
    webcrypto: wc,
    subtle: wc.subtle,
    getRandomValues: function(a) { return wc.getRandomValues(a); },
    randomBytes: bytes,
    randomUUID: function() { return wc.randomUUID(); },
    randomInt: function(min, max) { if (max === undefined) { max = min; min = 0; } return min + Math.floor(wc.getRandomValues(new Uint32Array(1))[0] / 4294967296 * (max - min)); },
    createHash: unsupported('createHash'),
    createHmac: unsupported('createHmac'),
    createCipheriv: unsupported('createCipheriv'),
    createDecipheriv: unsupported('createDecipheriv'),
    pbkdf2Sync: unsupported('pbkdf2Sync'),
    scryptSync: unsupported('scryptSync')
  };
}
function require(id) { return __requireFor(id, __ownIdOrNull); }
function __requireFor(id, owner) {
  __requireOwner = owner;
  return __resolveRequire(id);
}
function __resolveRequire(id) {
  if (id === 'obsidian') {
    // The namespace is fully populated by the compat layer before any plugin
    // evaluates (see setting-tab.ts, which ends with registerFallbackShims()).
    return window.obsidian || {};
  }
  if (id === 'obsidian-daily-notes-interface') return window.__obsidianDailyNotesInterface || {};
  if (id === 'moment') return window.moment;
  if (id === 'path' || id === 'node:path') return window.__slatebasePath || {};
  if (id === 'buffer' || id === 'node:buffer') return { Buffer: window.Buffer };
  if (id === 'zlib' || id === 'node:zlib') return __zlibStub(id);
  if (id === 'electron') return __electronStub(id);
  if (id === 'os' || id === 'node:os') return __osStub();
  if (id === 'url' || id === 'node:url') return __urlStub();
  if (id === 'util' || id === 'node:util') return __utilStub();
  if (id === 'fs' || id === 'node:fs' || id === 'fs/promises' || id === 'node:fs/promises') return id.endsWith('promises') ? __fsStub(id).promises : __fsStub(id);
  if (id === 'crypto' || id === 'node:crypto') return __cryptoStub(id);
  // A browser cannot listen on a port. esbuild's __toESM copies OWN keys only, so the
  // Proxy stub below would leave \`http.createServer\` undefined (Omnisearch's API server).
  // Real own keys, inert server, and a warning so the gap is never silent.
  if (id === 'http' || id === 'https' || id === 'node:http' || id === 'node:https') {
    return __netStub(id);
  }
  if (id === 'child_process' || id === 'node:child_process') return __childProcessStub(id);
  // Obsidian ships @replit/codemirror-vim and plugins reach it with window.require (Word Smith).
  // Its global Vim API is the same object the compat layer exposes as CodeMirrorAdapter.Vim,
  // which forwards to the lazily loaded engine (see vim-adapter.ts).
  if (id === '@replit/codemirror-vim') return { Vim: window.CodeMirrorAdapter ? window.CodeMirrorAdapter.Vim : undefined };
  if (id === '@codemirror/state') return window.__codemirrorState || {};
  if (id === '@codemirror/view') return (typeof __slatebasePluginId !== 'undefined' && window.__slatebaseScopedCmView) ? window.__slatebaseScopedCmView(__slatebasePluginId) : (window.__codemirrorView || {});
  if (id === '@codemirror/language') return window.__codemirrorLanguage || {};
  if (id === '@codemirror/commands') return window.__codemirrorCommands || {};
  if (id === '@codemirror/autocomplete') return window.__codemirrorAutocomplete || {};
  if (id === '@codemirror/search') return window.__codemirrorSearch || {};
  if (id === '@codemirror/lint') return window.__codemirrorLint || {};
  // Folded into @codemirror/commands during the CM6 beta; the shim re-exports
  // the real history API under the legacy module name.
  if (id === '@codemirror/history') return window.__codemirrorHistory || {};
  if (id.startsWith('@codemirror/')) { if (!__requireWarnedModules.has(id)) { __requireWarnedModules.add(id); console.warn('[PluginLoader] Plugin "' + __ownerLabel(__requireOwner) + '" requires module "' + id + '", which is not available — returning a safe stub. Plugin features using this module may not work.'); } return __unknownModuleStub(id); }
  if (id === '@lezer/common') return window.__lezerCommon || {};
  if (id === '@lezer/lr') return window.__lezerLr || {};
  if (id === '@lezer/highlight') return window.__lezerHighlight || {};
  if (id.startsWith('@lezer/')) { if (!__requireWarnedModules.has(id)) { __requireWarnedModules.add(id); console.warn('[PluginLoader] Plugin "' + __ownerLabel(__requireOwner) + '" requires module "' + id + '", which is not available — returning a safe stub.'); } return __unknownModuleStub(id); }
  if (id.startsWith('./locale/')) {
    // A plugin that bundles its OWN moment copy asks for its locale file this way. The
    // locale file would have to register itself on that private copy, which cannot be
    // done from outside the bundle, so it stays English. Plugins using the shared moment
    // (require('moment') / import from 'obsidian') get every locale. Not a plugin
    // malfunction, so debug level instead of a warning.
    if (!__requireWarnedModules.has(id)) { __requireWarnedModules.add(id); console.debug('[PluginLoader] Plugin "' + __ownerLabel(__requireOwner) + '" bundles its own moment and requested "' + id + '" — dates stay English for that plugin (the shared moment has all locales).'); }
    return __unknownModuleStub(id);
  }
  if (!__requireWarnedModules.has(id)) { __requireWarnedModules.add(id); console.warn('[PluginLoader] Plugin "' + __ownerLabel(__requireOwner) + '" requires unknown module "' + id + '" — returning a safe stub. Plugin features using this module will not work.'); }
  return __unknownModuleStub(id);
}
// Obsidian runs in Electron, where window.require is the Node loader. Plugins call it directly
// (Full Calendar: window.require("http") for its OAuth callback server, window.require("electron")),
// not only the bundler's own require. One shared function serves every plugin, so it must not
// bind the first plugin's id: CodeMirror view scoping stays with each bundle's own require.
if (typeof window.require !== 'function') {
  window.require = function(id) {
    if (id === '@codemirror/view') return window.__codemirrorView || {};
    return __requireFor(id, typeof window.__slatebaseCurrentPluginId === 'function' ? window.__slatebaseCurrentPluginId() : null);
  };
}
if (!window.CodeMirror) { window.CodeMirror = { defineMode: function(){}, defineMIME: function(){}, defineExtension: function(){}, defineOption: function(){}, registerHelper: function(){}, registerGlobalHelper: function(){}, modes: {}, mimeModes: {}, resolveMode: function(){return {};}, getMode: function(){return {token:function(){return null;}};}, modeInfo: [], Pass: {} }; }
if (!window.CodeMirrorAdapter) { window.CodeMirrorAdapter = { commands: {}, Vim: { defineAction: function(){}, handleEx: function(){}, enterInsertMode: function(){}, mapCommand: function(){} } }; }
${bundle}
export default module.exports.default || module.exports;
`;
    const blob = new Blob([wrappedBundle], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    registerBundleUrl(url, pluginId);
    try {
      const module = await import(/* @vite-ignore */ url);
      return module as Record<string, unknown>;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Create a timeout promise that rejects after the specified duration.
   *
   * @param ms - Timeout in milliseconds
   * @param pluginId - Plugin ID for error messages
   * @returns A promise that rejects with a timeout error
   */
  private createTimeout(ms: number, pluginId: string): Promise<never> {
    return new Promise<never>((_, reject) => {
      setTimeout(() => {
        reject(new Error(`onload() timed out after ${ms}ms for plugin "${pluginId}"`));
      }, ms);
    });
  }

  /**
   * Update the internal status of a plugin and notify via callback.
   *
   * @param pluginId - The plugin to update
   * @param status - New status
   * @param manifest - Plugin manifest (for creating/updating the record)
   * @param error - Optional error message
   */
  private setStatus(
    pluginId: string,
    status: PluginLoaderStatus,
    _manifest: PluginManifest,
    error?: string
  ): void {
    const existing = this.plugins.get(pluginId);
    if (existing) {
      existing.status = status;
    }
    this.deps.onStatusChange(pluginId, status, error);
  }

  /**
   * Convert a PluginManifest (Zod-inferred) to PluginManifestData (runtime type).
   *
   * Copies the manifest wholesale. Picking out a fixed field list dropped
   * everything else the manifest declares — authorUrl, fundingUrl, helpUrl,
   * isDesktopOnly — even though both manifest schemas use `.passthrough()`
   * specifically to keep those fields around for the plugin to read.
   */
  private toManifestData(manifest: PluginManifest): PluginManifestData {
    // Obsidian sets `dir` on every manifest a plugin sees (also its own `this.manifest`);
    // plugins build file paths from it in onload (e.g. Fit's log file).
    return withPluginDir({
      ...manifest,
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
    });
  }
}
