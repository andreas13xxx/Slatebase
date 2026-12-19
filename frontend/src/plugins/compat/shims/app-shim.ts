import type {
  Hotkey,
  IAppShim,
  IFileManagerShim,
  IMetadataCacheShim,
  IVaultShim,
  IWorkspaceShim,
  PluginInstance,
  PluginManifestData,
  EventRef,
} from '../types';
import { createEventSurface, type EventSurface } from '../event-system';
import { FileManagerShim } from './file-manager-shim';
import { getPluginFolder, withPluginDir } from '../plugin-dir';
import { detectPlatform, readPlatformEnvironment } from '../platform-detection';
import { recordGapRead, recordGapCall, isObjectPrototypeMember } from '../api-gap-registry';
import type { Command, ICommandRegistry } from '../command-registry';
import type { ViewRegistry, WorkspaceLeaf } from '../view-registry';
import { scopeForPlugin } from '../plugin-execution-context';
import { debugOnce, warnNoOp, warnOnce } from '../log';
import { createCoreInternalPlugins, createBookmarksInternalPluginStub, createGraphInternalPluginStub, createSwitcherInternalPluginStub, ensureInstanceEvents } from '../internal-plugin-stubs';
import { Keymap, Scope, SecretStorage, getVaultSecretStorage } from '../obsidian-api-extensions';
import type { KeychainApiClient } from '../obsidian-api-extensions';
import { createEmbedRegistryShim } from '../embed-registry';
import { pluginSettingTabs } from '../setting-tab-registry';
import { createAppInternals } from '../app-internals';
import { getMetadataTypeManager } from '../metadata-type-manager';
import { resolveActiveTheme } from '../body-classes';
import { getRegisteredExtensionTypeMap, registerExtensionsForPlugin, unregisterExtensions } from '../file-view-registry';
import { IMAGE_EXTENSIONS, PDF_EXTENSIONS, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from '../../types';
import { fromFileCommandId, hotkeyToShortcut, isHotkey, shortcutsToFileValue, toFileCommandId } from '@slatebase/shared-contracts';
import { getFileBinding, getFileBindings, resetShortcut, setShortcuts } from '../../../state/keybindingsStore';

type OpeningBehavior = (file?: unknown) => unknown

/** Handler a plugin installed over `app.runOpeningBehavior`; `null` = the (empty) default. */
let openingBehavior: OpeningBehavior | null = null

function defaultOpeningBehavior(): void {
  // Slatebase restores the previous tabs/panes itself — nothing to open here.
}

/** Drops a plugin-installed opening behavior (vault switch / plugin unload). */
export function resetOpeningBehavior(): void {
  openingBehavior = null
}

/**
 * Runs the app's opening behavior once, after a vault's plugins are loaded — the point at which
 * Obsidian calls `app.runOpeningBehavior()`. A throwing or rejecting handler is logged, never fatal.
 */
export async function runVaultOpeningBehavior(): Promise<void> {
  try {
    await (openingBehavior ?? defaultOpeningBehavior)()
  } catch (err) {
    console.error('[AppShim] runOpeningBehavior failed:', err)
  }
}

/**
 * Which plugin an `app` object handed out by `AppShim.create()` belongs to.
 * Keyed by the plugin-facing (proxied) object, so a class that receives `app`
 * in its constructor (Modal) can tag its DOM without relying on the ambient
 * plugin context, which is gone when a modal opens from a DOM event handler.
 */
const appPluginIds = new WeakMap<object, string>();

/** The plugin id an AppShim was created for, or undefined for any other object. */
export function getAppPluginId(app: unknown): string | undefined {
  return typeof app === 'object' && app !== null ? appPluginIds.get(app) : undefined;
}

/**
 * Wrap a small shim object in the gap safety net every plugin-facing surface has
 * (quality.md): a member the shim does not emulate is recorded in the api-gap
 * registry, warned about once, and answered with a callable no-op instead of a
 * silent `undefined`. `target` is the receiver so getters keep the real `this`;
 * `then` stays `undefined` so an `await` on the object cannot hang.
 */
function withGapNet<T extends object>(target: T, shim: 'AppDom' | 'CustomCss', label: string): T {
  return new Proxy(target, {
    get(obj, prop) {
      if (typeof prop === 'symbol' || prop in obj) return Reflect.get(obj, prop, obj);
      if (prop === 'then') return undefined;
      if (isObjectPrototypeMember(prop)) return Reflect.get(obj, prop, obj);
      if (recordGapRead(shim, prop)) {
        warnOnce(
          `${shim}-gap::${prop}`,
          `[AppShim] Access to non-emulated ${label} member "${prop}". Slatebase returns a no-op function here, ` +
            `which is truthy — feature detection like \`if (${label}.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`,
        );
      }
      return () => {
        recordGapCall(shim, prop);
        return undefined;
      };
    },
  });
}

/** `app.dom` handles; a getter-backed object so `appContainerEl` always points at the live element. */
export function createAppDomShim(): { readonly appContainerEl: HTMLElement } {
  return withGapNet(
    {
      get appContainerEl(): HTMLElement {
        return document.querySelector<HTMLElement>('.app') ?? document.body;
      },
    },
    'AppDom',
    'app.dom',
  );
}

/** Base colour scheme in Obsidian's vocabulary: `obsidian` is dark, `moonstone` is light. Same source as `isDarkMode()`. */
export function getObsidianTheme(): 'obsidian' | 'moonstone' {
  return resolveActiveTheme() === 'dark' ? 'obsidian' : 'moonstone';
}

/** Slatebase's colour scheme is a user setting, so a plugin cannot switch it. */
export function changeObsidianTheme(): void {
  warnOnce('AppShim.changeTheme', '[AppShim] changeTheme: the colour scheme is a user setting in Slatebase — no-op.');
}

/**
 * `app.customCss` — read-only view of the applied theme and snippets (Style Settings and
 * theme-aware plugins read it). Themes and snippets are managed in Slatebase's settings,
 * so the mutating methods only warn. Shared by AppShim and the `window.app` stub.
 */
export function createCustomCssShim() {
  return withGapNet(
    {
      /**
       * Active theme id as Slatebase stores it (a vault theme folder name, or `builtin:<name>`),
       * not Obsidian's display name; empty string means the default look.
       */
      get theme(): string {
        return document.documentElement.getAttribute('data-obsidian-theme') ?? '';
      },
      themes: {} as Record<string, unknown>,
      /** Ids of the CSS snippets currently applied. */
      get snippets(): string[] {
        return [...document.querySelectorAll('style[data-snippet-id]')]
          .map((el) => el.getAttribute('data-snippet-id') ?? '')
          .filter(Boolean);
      },
      get enabledSnippets(): Set<string> {
        return new Set(this.snippets);
      },
      setTheme: (): void => {
        warnOnce('AppShim.customCss.setTheme', '[AppShim] customCss.setTheme: themes are managed in Slatebase settings — no-op.');
      },
      setCssEnabledStatus: (): void => {
        warnOnce('AppShim.customCss.setCssEnabledStatus', '[AppShim] customCss.setCssEnabledStatus: snippets are managed in Slatebase settings — no-op.');
      },
      requestLoadTheme: (): void => {
        debugOnce('AppShim.customCss.requestLoadTheme', '[AppShim] customCss.requestLoadTheme: Slatebase applies themes itself — no-op.');
      },
      requestLoadSnippets: (): void => {
        debugOnce('AppShim.customCss.requestLoadSnippets', '[AppShim] customCss.requestLoadSnippets: Slatebase applies snippets itself — no-op.');
      },
    },
    'CustomCss',
    'app.customCss',
  );
}

/** The shape of Obsidian's internal `app.commands`. */
export type CommandManagerShim = ReturnType<typeof createCommandManager>

/**
 * Build Obsidian's internal command manager over a command registry.
 *
 * A standalone factory rather than an AppShim field because `window.app` needs
 * the same manager: AppShim instances are per-plugin, but `window.app` is one
 * global that plugins also reach commands through (Kanban patches
 * `executeCommand`, editing-toolbar reads `findCommand` at startup). Building it
 * from the shared registry is what keeps both paths pointed at one command set.
 *
 * Kanban monkey-patches commands.executeCommand to intercept hotkeys.
 * LiveSync calls executeCommandById('app:reload') to restart.
 */
export function createCommandManager(commandRegistry: ICommandRegistry | undefined) {
  return {
    get commands(): Record<string, Command> {
      const out: Record<string, Command> = {}
      for (const cmd of commandRegistry?.getCommands() ?? []) out[cmd.id] = cmd
      return out
    },
    findCommand: (id: string): Command | undefined => commandRegistry?.getCommand(id),
    listCommands: (): Command[] => commandRegistry?.getCommands() ?? [],
    executeCommand: (command: { id: string }): boolean => {
      if (!commandRegistry?.getCommand(command.id)) return false
      commandRegistry.executeCommand(command.id)
      return true
    },
    executeCommandById: (id: string): boolean => {
      if (id === 'app:reload') {
        // Simulate Obsidian's app reload by refreshing the page
        window.location.reload()
        return true
      }
      if (!commandRegistry?.getCommand(id)) return false
      commandRegistry.executeCommand(id)
      return true
    },
  }
}

/** The shape of Obsidian's internal `app.hotkeyManager`. */
export type HotkeyManagerShim = ReturnType<typeof createHotkeyManager>

/**
 * Build Obsidian's internal hotkey manager over a command registry.
 *
 * Undocumented but widely used — Excalidraw's `addDefaultHotkeys`,
 * editing-toolbar's `customKeys[id]` lookups during startup command-ID
 * migration. `customKeys` mirrors the vault's `.obsidian/hotkeys.json` (command ID → bindings, keyed by
 * the ID Obsidian uses); it must exist as an object or plugins that index into it directly
 * (`customKeys[id]`) crash on `undefined[id]`. `setHotkeys` writes the file (an empty list unbinds the
 * command), `removeHotkeys` takes the command back to its default.
 */
export function createHotkeyManager(commandRegistry: ICommandRegistry | undefined) {
  const getDefaultKeys = (): Record<string, Hotkey[]> => {
    const out: Record<string, Hotkey[]> = {}
    for (const cmd of commandRegistry?.getCommands() ?? []) {
      if (cmd.hotkeys?.length) out[cmd.id] = cmd.hotkeys
    }
    return out
  }
  const getCustom = (commandId: string): Hotkey[] | undefined => {
    const shortcuts = getFileBinding(fromFileCommandId(commandId))
    return shortcuts ? (shortcutsToFileValue(shortcuts) as Hotkey[]) : undefined
  }
  const setHotkeys = (commandId: string, hotkeys: Hotkey[]): void => {
    // Anything the file could not hold is refused, not half-applied (a plugin may send any shape).
    if (!Array.isArray(hotkeys) || !hotkeys.every(isHotkey)) {
      warnNoOp('hotkeyManager', 'setHotkeys', `Hotkeys for "${commandId}" were not valid and were not saved.`)
      return
    }
    setShortcuts(fromFileCommandId(commandId), hotkeys.map((h) => hotkeyToShortcut(h)))
  }
  const removeHotkeys = (commandId: string): void => {
    resetShortcut(fromFileCommandId(commandId))
  }
  // A live view of the file, not a copy: writes and deletes (a plugin migrating command IDs does
  // `customKeys[new] = customKeys[old]; delete customKeys[old]`) go to the file.
  const customKeys = new Proxy(Object.create(null) as Record<string, Hotkey[]>, {
    get: (_target, key) => (typeof key === 'string' ? getCustom(key) : undefined),
    has: (_target, key) => typeof key === 'string' && getCustom(key) !== undefined,
    set: (_target, key, value) => {
      if (typeof key === 'string') setHotkeys(key, value as Hotkey[])
      return true
    },
    deleteProperty: (_target, key) => {
      if (typeof key === 'string') removeHotkeys(key)
      return true
    },
    ownKeys: () => getFileBindings().map(([commandId]) => toFileCommandId(commandId)),
    getOwnPropertyDescriptor: (_target, key) =>
      typeof key === 'string' && getCustom(key) !== undefined
        ? { value: getCustom(key), writable: true, enumerable: true, configurable: true }
        : undefined,
  })
  return {
    customKeys,
    get defaultKeys(): Record<string, Hotkey[]> {
      return getDefaultKeys()
    },
    getHotkeys: (commandId: string): Hotkey[] | undefined => getCustom(commandId) ?? getDefaultKeys()[commandId],
    getDefaultHotkeys: (commandId: string): Hotkey[] | undefined => getDefaultKeys()[commandId],
    setHotkeys,
    removeHotkeys,
    addDefaultHotkeys: (commandId: string, hotkeys: Hotkey[]): void => {
      for (const hk of hotkeys) commandRegistry?.registerHotkey(commandId, hk)
    },
    // Obsidian recomputes its hotkey lookup table here. Ours is derived on read
    // (see defaultKeys), so there is nothing to rebuild.
    bake: (): void => {},
  }
}

/**
 * The app-wide `Scope` backing `App.scope`. Real Obsidian has exactly one App
 * instance, so `app.scope.register(...)` calls from different plugins accumulate
 * into the same global hotkey set; sharing one instance here (rather than one per
 * AppShim, since every plugin gets its own AppShim) reproduces that. Pushed onto
 * the shared scope stack once — see `ensureAppScopeActive` — so registrations
 * actually receive keydown events instead of sitting inert.
 */
const appScope = new Scope();
let appScopeActive = false;

/**
 * Push the shared `appScope` onto the scope stack the first time any AppShim is
 * constructed. It is the base of the stack and is never popped, matching real
 * Obsidian where the root scope is active for the lifetime of the app.
 */
function ensureAppScopeActive(keymap: Keymap): void {
  if (appScopeActive) return;
  keymap.pushScope(appScope);
  appScopeActive = true;
}

/**
 * AppShim — Obsidian App API emulation.
 *
 * Provides the central entry point for plugins to access the emulated Obsidian API:
 * - `vault`: IVaultShim instance bound to the current vault context
 * - `workspace`: IWorkspaceShim instance bound to the current vault context
 * - `metadataCache`: IMetadataCacheShim instance bound to the current vault context
 * - `plugins`: plugin registry with plugins map, enabledPlugins set, and getPlugin method
 *
 * Uses an ES6 Proxy to intercept non-emulated property/method access. A `get`
 * trap cannot tell a property read from a method lookup, so both receive the
 * same callable no-op, warned once per property per plugin. Note that a function
 * is truthy, so `if (app.someMissingThing)` takes the wrong branch — every such
 * access is recorded in the api-gap-registry so the gaps stay enumerable.
 *
 * Per-vault-context instances: each vault gets its own AppShim instance with sub-shims
 * bound to that same vault context.
 *
 * @example
 * ```ts
 * const appShim = AppShim.create({
 *   vault: myVaultShim,
 *   workspace: myWorkspaceShim,
 *   metadataCache: myMetadataCacheShim,
 *   pluginId: 'my-plugin',
 * });
 * const file = appShim.vault.getAbstractFileByPath('notes/hello.md');
 * ```
 */
export class AppShim implements IAppShim {
  /** The vault shim bound to the current vault context */
  readonly vault: IVaultShim;

  /** The workspace shim bound to the current vault context */
  readonly workspace: IWorkspaceShim;

  /** The metadata cache shim bound to the current vault context */
  readonly metadataCache: IMetadataCacheShim;

  /** The file manager shim for rename/frontmatter/link operations */
  readonly fileManager: IFileManagerShim;

  /** Plugin registry exposing active plugins, enabled set, and lookup */
  readonly plugins: EventSurface & {
    plugins: Record<string, PluginInstance>;
    enabledPlugins: Set<string>;
    manifests: Record<string, PluginManifestData>;
    getPlugin(id: string): PluginInstance | undefined;
    /** Vault-relative folder that holds all plugins (`.obsidian/plugins`). */
    getPluginFolder(): string;
    /** Load and start a plugin for this session without persisting it (Obsidian `enablePlugin`). */
    enablePlugin(pluginId: string): Promise<boolean>;
    /** Stop a plugin for this session without persisting it (Obsidian `disablePlugin`). */
    disablePlugin(pluginId: string): Promise<void>;
    loadManifests(): Promise<void>;
    requestSaveConfig(): Promise<void>;
    enablePluginAndSave(pluginId: string): Promise<void>;
    disablePluginAndSave(pluginId: string): Promise<void>;
  };

  /**
   * Internal plugins stub (used by obsidian-daily-notes-interface and other plugins).
   * Most entries are `{ enabled, instance }` wrappers; core plugins that expose their
   * own Component-like API directly (e.g. `canvas`, which Excalidraw reaches into via
   * `._loaded`/`.load()`/`.views.canvas(leaf)`) don't fit that shape, hence `unknown`.
   */
  readonly internalPlugins: EventSurface & {
    plugins: Record<string, unknown>;
    getPluginById(id: string): { enabled: boolean; instance: unknown } | undefined;
    getEnabledPluginById(id: string): unknown;
  };

  /**
   * The App's global `Scope` (documented API: `App.scope`). Plugins call
   * `app.scope.register(modifiers, key, callback)` directly to add app-wide
   * hotkeys — e.g. obsidian-tasks-plugin registers its "toggle done" shortcut
   * this way in onload(). Shared across every plugin's AppShim (see `appScope`
   * above) and kept active on the scope stack for the app's lifetime.
   */
  readonly scope: Scope;

  /** Plugin ID used for scoping console warnings */
  private readonly pluginId: string;

  /** Internal plugins map (mutable for registration/unregistration) */
  private readonly pluginsMap: Record<string, PluginInstance>;

  /** Internal enabled plugins set (mutable for registration/unregistration) */
  private readonly enabledPluginsSet: Set<string>;

  /** Internal id → manifest map (mutable for registration/unregistration) */
  private readonly manifestsMap: Record<string, PluginManifestData>;

  /**
   * Creates an AppShim instance.
   *
   * @param options.vault - Vault shim instance bound to vault context
   * @param options.workspace - Workspace shim instance bound to vault context
   * @param options.metadataCache - MetadataCache shim instance bound to vault context
   * @param options.pluginId - Plugin ID for scoping non-emulated access warnings
   */
  constructor(options: {
    vault: IVaultShim;
    workspace: IWorkspaceShim;
    metadataCache: IMetadataCacheShim;
    pluginId: string;
    commandRegistry?: ICommandRegistry;
    apiClient?: KeychainApiClient;
    vaultId?: string;
    /** View registry backing `app.viewRegistry.getViewCreatorByType()`. */
    viewRegistry?: ViewRegistry;
    pluginManager?: {
      /** Re-fetch manifest data for installed plugins from the backend. */
      loadManifests(): Promise<void>;
      /** Wait until any in-flight plugin registry writes have been persisted. */
      requestSaveConfig(): Promise<void>;
      /** Load and start a plugin for this session; the persisted state is left alone. */
      enablePlugin(pluginId: string): Promise<boolean>;
      /** Stop a plugin for this session; the persisted state is left alone. */
      disablePlugin(pluginId: string): Promise<void>;
      /** Enable (loading it first if needed) and persist the plugin's enabled state. */
      enablePluginAndSave(pluginId: string): Promise<void>;
      /** Disable and persist the plugin's disabled state. */
      disablePluginAndSave(pluginId: string): Promise<void>;
    };
  }) {
    this.vault = options.vault;
    this.viewRegistrySource = options.viewRegistry ?? null;
    // One keychain per vault, shared by all plugins (Obsidian's secretStorage is vault-wide, too).
    this.secretStorage = options.apiClient && options.vaultId
      ? getVaultSecretStorage(options.apiClient, options.vaultId)
      : new SecretStorage({
          // No server behind this keychain (no API client or vault): reads are empty, and a write is
          // refused so SecretStorage rolls it back and warns, instead of pretending it was stored.
          apiClient: {
            listKeychainSecrets: async () => [],
            getKeychainSecret: async () => null,
            setKeychainSecret: async () => {
              warnOnce('AppShim.secretStorage.detached', '[AppShim] app.secretStorage has no vault keychain behind it (no API client); secrets cannot be stored.');
              throw new Error('No vault keychain is attached');
            },
          },
          vaultId: '',
        });
    // Scoped per-plugin: `on`/`onLayoutReady` bind options.pluginId into a
    // closure so any callback registered through this plugin's `app.workspace`
    // (and its deferred/event-triggered invocations) is tagged correctly for
    // createEl()'s data-plugin-id, regardless of how much async work the
    // plugin's onload() does first. See plugin-execution-context.ts — ambient
    // "currently executing plugin" tracking alone doesn't survive `await`.
    this.workspace = scopeForPlugin(options.workspace, options.pluginId, ['on', 'onLayoutReady']);
    this.metadataCache = options.metadataCache;
    this.fileManager = FileManagerShim.wrapWithProxy(new FileManagerShim(options.vault));
    this.pluginId = options.pluginId;
    // Built here rather than as field initializers: those run before the
    // constructor body, so they would capture commandRegistry as undefined.
    this.commands = createCommandManager(options.commandRegistry);
    this.hotkeyManager = createHotkeyManager(options.commandRegistry);
    this.scope = appScope;
    ensureAppScopeActive(this.keymap);

    // Plugins registry — delegates to window.app.plugins so that every plugin's
    // AppShim (and the `leaf.app` used by opened views) shares one registry.
    // Without this, `app.plugins.getPlugin(id)` — used by plugins to look up
    // their own or another plugin's instance/settings (e.g. Excalidraw) —
    // always returned undefined, since each AppShim otherwise got its own
    // private, never-populated map. Falls back to a local map if window.app
    // isn't initialized yet (e.g. in unit tests constructing AppShim directly).
    const globalPlugins = (window as unknown as {
      app?: {
        plugins?: {
          plugins: Record<string, PluginInstance>;
          enabledPlugins: Set<string>;
          manifests?: Record<string, PluginManifestData>;
        };
      };
    }).app?.plugins;
    this.pluginsMap = globalPlugins?.plugins ?? {};
    this.enabledPluginsSet = globalPlugins?.enabledPlugins ?? new Set();
    // Obsidian's `manifests` maps plugin id → manifest. It used to be aliased
    // to `pluginsMap`, which maps id → plugin *instance*: every read of
    // `app.plugins.manifests[id].version` (or `.id`, `.name`) came back
    // undefined, since an instance carries those under `.manifest`.
    this.manifestsMap = globalPlugins?.manifests ?? {};

    // `app.plugins` is an `Events` in Obsidian (`changed`); share the global registry's emitter so
    // every plugin's AppShim hears the same events.
    const globalEvents = globalPlugins as unknown as Partial<EventSurface> | undefined;
    const pluginEvents: EventSurface = globalEvents?.on && globalEvents.off && globalEvents.offref && globalEvents.trigger
      ? (globalEvents as EventSurface)
      : createEventSurface();

    // Create the plugins property with live references
    this.plugins = {
      on: (event, callback, context) => pluginEvents.on(event, callback, context),
      off: (event, callback) => pluginEvents.off(event, callback),
      offref: (ref) => pluginEvents.offref(ref),
      trigger: (event, ...args) => pluginEvents.trigger(event, ...args),
      plugins: this.pluginsMap,
      enabledPlugins: this.enabledPluginsSet,
      manifests: this.manifestsMap,
      getPlugin: (id: string): PluginInstance | undefined => {
        return this.pluginsMap[id];
      },
      getPluginFolder: (): string => getPluginFolder(),
      enablePlugin: async (pluginId: string): Promise<boolean> => {
        if (options.pluginManager?.enablePlugin) {
          return options.pluginManager.enablePlugin(pluginId);
        }
        warnNoOp(this.pluginId, 'plugins.enablePlugin');
        return false;
      },
      disablePlugin: async (pluginId: string): Promise<void> => {
        if (options.pluginManager?.disablePlugin) {
          await options.pluginManager.disablePlugin(pluginId);
        } else {
          warnNoOp(this.pluginId, 'plugins.disablePlugin');
        }
      },
      loadManifests: async (): Promise<void> => {
        if (options.pluginManager?.loadManifests) {
          await options.pluginManager.loadManifests();
        } else {
          warnNoOp(this.pluginId, 'plugins.loadManifests');
        }
      },
      requestSaveConfig: async (): Promise<void> => {
        if (options.pluginManager?.requestSaveConfig) {
          await options.pluginManager.requestSaveConfig();
        } else {
          warnNoOp(this.pluginId, 'plugins.requestSaveConfig');
        }
      },
      enablePluginAndSave: async (pluginId: string): Promise<void> => {
        if (options.pluginManager?.enablePluginAndSave) {
          await options.pluginManager.enablePluginAndSave(pluginId);
        } else {
          warnNoOp(this.pluginId, 'plugins.enablePluginAndSave');
        }
      },
      disablePluginAndSave: async (pluginId: string): Promise<void> => {
        if (options.pluginManager?.disablePluginAndSave) {
          await options.pluginManager.disablePluginAndSave(pluginId);
        } else {
          warnNoOp(this.pluginId, 'plugins.disablePluginAndSave');
        }
      },
    };

    // Internal plugins stub — delegates to window.app.internalPlugins so that
    // vault config updates (e.g. daily-notes folder) are visible to all plugin instances.
    // Falls back to a local default if window.app.internalPlugins is not yet initialized.
    const globalInternalPlugins = (window as unknown as { app?: { internalPlugins?: AppShim['internalPlugins'] } }).app?.internalPlugins;
    if (globalInternalPlugins) {
      this.internalPlugins = globalInternalPlugins;
    } else {
      this.internalPlugins = {
        ...createEventSurface(),
        plugins: {
          // Every core plugin id Obsidian has; the richer stubs below override their entries.
          ...createCoreInternalPlugins(),
          'daily-notes': { enabled: true, instance: { options: {} } },
          'templates': { enabled: false, instance: { options: { folder: '' } } },
          // See installObsidianGlobals() in install-globals.ts — must stay disabled.
          'page-preview': { enabled: false, instance: { options: {} } },
          // See installObsidianGlobals() in install-globals.ts for why this stub
          // exists — kept in sync here for the (test-only) path where AppShim
          // constructs its own internalPlugins instead of sharing window.app's.
          'graph': createGraphInternalPluginStub(),
          'switcher': createSwitcherInternalPluginStub(),
          'bookmarks': createBookmarksInternalPluginStub(),
          'canvas': {
            enabled: false,
            _loaded: true,
            load: () => {},
            instance: { options: {} },
            views: {
              canvas: (_leaf: unknown) => ({
                canvas: {
                  createFileNode: (_opts: unknown) => ({
                    setFilePath: (_path: string, _subpath?: string) => { warnNoOp('canvas', 'createFileNode().setFilePath', 'Slatebase has no embeddable canvas node; the file is not shown.') },
                    render: () => { warnNoOp('canvas', 'createFileNode().render', 'Slatebase has no embeddable canvas node; nothing is drawn.') },
                    containerEl: document.createElement('div'),
                  }),
                  // Nodes created above are never attached, so there is nothing to remove.
                  removeNode: (_node: unknown) => {},
                  setReadonly: (_readonly: boolean) => { warnNoOp('canvas', 'setReadonly', 'Slatebase has no embeddable canvas to lock.') },
                },
              }),
            },
          },
        },
        getPluginById: (id: string) => {
          const p = this.internalPlugins.plugins[id] as { enabled: boolean; instance: unknown } | undefined;
          return ensureInstanceEvents(id, p ?? { enabled: false, instance: { options: {} } });
        },
        getEnabledPluginById: (id: string) => {
          const p = this.internalPlugins.plugins[id] as { enabled: boolean; instance: unknown } | undefined;
          return p?.enabled ? p.instance : null;
        },
      };
    }
  }

  /**
   * embedRegistry — Obsidian-internal API for rendering custom embed types
   * inline for `![[file.ext]]` (undocumented; not in the public
   * obsidian.d.ts — see ../embed-registry.ts for the full implementation,
   * the real-plugin sources it was cross-checked against, and the
   * `embedByExtension.md` default it seeds for Kanban's card-editor hack).
   * `window.app.embedRegistry` (set up in plugin-context.ts/install-globals.ts)
   * shares the same underlying registrations as `this.app.embedRegistry` here
   * — both are built by `createEmbedRegistryShim()` over one module-level
   * `embedByExtension` record, so a plugin's `registerExtension()` call is
   * visible however a later reader reaches the registry.
   */
  readonly embedRegistry = createEmbedRegistryShim()

  /**
   * commands — Obsidian-internal command manager.
   * Kanban monkey-patches commands.executeCommand to intercept hotkeys.
   * LiveSync calls executeCommandById('app:reload') to restart.
   * editing-toolbar calls commands.findCommand() during startup to migrate command IDs.
   * Backed by the shared CommandRegistry when one is provided, so this reflects the
   * same commands plugins register via `this.addCommand(...)`.
   */
  readonly commands: CommandManagerShim

  /**
   * hotkeyManager — Obsidian-internal hotkey manager (undocumented but widely used
   * by plugins, e.g. Excalidraw's `addDefaultHotkeys`, editing-toolbar's
   * `customKeys[id]` lookups during startup command-ID migration).
   * `customKeys` is a live view of the vault's `.obsidian/hotkeys.json`: reads, writes and
   * deletes go to the file (see createHotkeyManager).
   * `defaultKeys` and `addDefaultHotkeys` are backed by the shared CommandRegistry.
   */
  readonly hotkeyManager: HotkeyManagerShim

  /**
   * setting — Obsidian's Settings modal controller (undocumented but used by
   * plugins to steer users to their own settings tab, e.g. Excalidraw calls
   * `app.setting.open()` / `openTabById(id)` on a version mismatch to prompt
   * reconfiguration). `open()`/`openTabById()` open Slatebase's settings through
   * the `app:open-settings` command (no jump to one tab); `close()` and the
   * tab registration methods cannot be honoured and warn.
   */
  readonly setting = {
    /** No settings tab is ever open from a plugin's point of view. */
    activeTab: null as unknown,
    /** Tabs of loaded community plugins (Obsidian: `app.setting.pluginTabs`), shared by every shim and kept by `SettingTabRegistry`. */
    pluginTabs: pluginSettingTabs,
    /** Core settings tabs (Obsidian: `app.setting.settingTabs`). Slatebase has none, so plugins always see an empty list. */
    settingTabs: [] as unknown[],
    /** Opens Slatebase's settings (the `app:open-settings` command). */
    open: (): void => {
      if (!this.commands.executeCommandById('app:open-settings')) {
        warnNoOp('app.setting', 'open', 'The `app:open-settings` command is not registered, so the settings cannot be opened.')
      }
    },
    close: (): void => { warnNoOp('app.setting', 'close', 'The settings close with Escape or their close button; a plugin cannot close them.') },
    /**
     * Opens the settings. Slatebase cannot jump to one tab by id from here, so the settings open
     * where the user left them; the return value says whether they opened.
     */
    openTabById: (_id: string): boolean => {
      const opened = this.commands.executeCommandById('app:open-settings')
      if (!opened) warnNoOp('app.setting', 'openTabById', 'The `app:open-settings` command is not registered, so the settings cannot be opened.')
      return opened
    },
    addSettingTab: (_tab: unknown): void => {
      warnNoOp('app.setting', 'addSettingTab', 'Only Plugin.addSettingTab() registers a tab; app-level tabs are not shown.')
    },
    removeSettingTab: (_tab: unknown): void => {
      warnNoOp('app.setting', 'removeSettingTab', 'Only tabs added through Plugin.addSettingTab() exist.')
    },
  }

  private _renderContext: unknown = null;

  /**
   * `app.renderContext` — the `RenderContext` Obsidian hands to `Value.renderTo()`
   * (TaskNotes calls `value.renderTo(el, app.renderContext)` for every Bases cell).
   * Without it the Proxy returned a truthy no-op function, which plugins then
   * treated as a real context. Created lazily (the global class is installed after
   * this module loads); `onOpenNote` makes rendered links open the note.
   */
  get renderContext(): unknown {
    if (this._renderContext) return this._renderContext;
    const Ctor = (window.obsidian as Record<string, unknown> | undefined)?.['RenderContext'] as
      (new () => { onOpenNote?: (path: string) => void }) | undefined;
    if (!Ctor) return undefined;
    const ctx = new Ctor();
    ctx.onOpenNote = (path: string) => { void this.workspace.openLinkText(path, ''); };
    this._renderContext = ctx;
    return ctx;
  }

  /** `app.dom` — app-level DOM handles; plugins anchor floating UI to `appContainerEl`. */
  readonly dom = createAppDomShim();

  /** `app.customCss` — read-only theme/snippet view, see `createCustomCssShim`. */
  readonly customCss = createCustomCssShim();

  /** Base colour scheme in Obsidian's vocabulary (`obsidian` = dark, `moonstone` = light). */
  getTheme(): 'obsidian' | 'moonstone' {
    return getObsidianTheme();
  }

  /** The colour scheme is a user setting in Slatebase; a plugin cannot switch it. */
  changeTheme(): void {
    changeObsidianTheme();
  }

  /**
   * `app.setTheme('obsidian' | 'moonstone' | 'system')` — Obsidian's other spelling of the colour-scheme switch
   * (Minimal Settings calls it for its light/dark toggle). Same no-op as `changeTheme`.
   */
  setTheme(): void {
    changeObsidianTheme();
  }

  /**
   * metadataTypeManager - Obsidian's registry of property types and their widgets. One
   * window-wide instance (see metadata-type-manager.ts) shared with the property
   * editor, so widgets and getTypeInfo patches a plugin installs take effect there.
   */
  readonly metadataTypeManager = getMetadataTypeManager()

  /**
   * keymap — Obsidian's hotkey scope manager. Views and modals push their own
   * `Scope` here (typically `app.keymap.pushScope(this.scope)` in `onOpen()`,
   * popped again in `onClose()`) to get first refusal on keydown events while
   * active. `pushScope`/`popScope` operate on a stack shared across every
   * `Keymap` instance (see `obsidian-api-extensions.ts`), matching real
   * Obsidian where hotkey scoping is global to the window, not per-App.
   */
  readonly keymap = new Keymap()

  /**
   * Whether the app is running on a mobile device. Derived from the same
   * detection as `Platform.isMobile`, so the two cannot disagree — plugins read
   * both, and a browser build serves phones as well as desktops.
   */
  readonly isMobile: boolean = detectPlatform(readPlatformEnvironment()).isMobile

  /** Unique app ID (vault identifier). Used by Dataview, Excalidraw for caching. */
  get appId(): string {
    const vault = this.vault as { getUniqueName?: () => string }
    return `slatebase-${vault.getUniqueName?.() ?? this.vault.getName()}`
  }

  /**
   * Returns the user's configured accent color, resolved from the same
   * `--interactive-accent` CSS variable Slatebase's theme already exposes
   * (see obsidian-compat.css). Excalidraw's dynamic-styling code
   * (`setDynamicStyle` → `app.getAccentColor()`) blends the toolbar's
   * palette against this color — without it the call throws (missing
   * method), `setDynamicStyle`'s try/catch swallows it and logs "Dynamic
   * styling failed", and every CSS variable it would have set on the
   * toolbar (icon fill, button backgrounds, borders, ...) is left unset,
   * which is why several toolbar icons render blank/invisible.
   */
  getAccentColor(): string {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--interactive-accent').trim()
    return value || '#7c3aed'
  }

  /**
   * Whether the dark theme is displayed (Obsidian API since 1.10.0). Resolves
   * `system` against the OS scheme, same as the `theme-dark` body class.
   * Without it the proxy fallback returned `undefined`, so every plugin
   * asking took the light branch.
   */
  isDarkMode(): boolean {
    return resolveActiveTheme() === 'dark'
  }

  /**
   * SecretStorage (Obsidian API since 1.11.4) — vault-scoped, backed by the
   * vault keychain (server-side, AES-256-GCM encrypted), shared by all plugins.
   * Assigned in the constructor, not here — see the field-initializer-ordering
   * note above `this.commands = createCommandManager(...)`: this needs
   * `this.vault`, which isn't set yet when field initializers run.
   */
  readonly secretStorage: SecretStorage

  /**
   * Retrieve value from localStorage for this vault (Obsidian API since 1.8.7).
   * Uses a vault-scoped prefix to isolate per-vault data.
   */
  loadLocalStorage(key: string): unknown {
    const vaultName = this.vault.getName()
    const prefixedKey = `slatebase-vault-${vaultName}-${key}`
    // The fallback holds the newest value for keys localStorage refused to
    // store, so it must win over a stale entry still sitting in storage.
    let stored: string | null = this.localStorageFallback.get(prefixedKey) ?? null
    if (stored === null) {
      try {
        stored = localStorage.getItem(prefixedKey)
      } catch {
        // storage unavailable — nothing persisted to read
      }
    }
    if (stored === null) return null
    // Obsidian stores JSON and returns the parsed value (booleans, objects,
    // ...). Entries written by older Slatebase versions may be raw strings.
    try {
      return JSON.parse(stored) as unknown
    } catch {
      return stored
    }
  }

  /**
   * In-memory values for keys `localStorage` refused to store (quota exceeded,
   * blocked storage). Keeps the value readable for the rest of the session, so
   * plugin flows (e.g. Templater's "I understand the risks" confirmation)
   * don't break — Obsidian's saveLocalStorage never throws either.
   */
  private readonly localStorageFallback = new Map<string, string>()

  /**
   * Save vault-specific value to localStorage (Obsidian API since 1.8.7).
   * If data is null, the entry will be cleared.
   */
  saveLocalStorage(key: string, data: unknown | null): void {
    const vaultName = this.vault.getName()
    const prefixedKey = `slatebase-vault-${vaultName}-${key}`
    if (data === null || data === undefined) {
      this.localStorageFallback.delete(prefixedKey)
      try {
        localStorage.removeItem(prefixedKey)
      } catch {
        // ignore — nothing to clear if storage is unavailable
      }
      return
    }
    const serialized = JSON.stringify(data)
    try {
      localStorage.setItem(prefixedKey, serialized)
      this.localStorageFallback.delete(prefixedKey)
    } catch (error) {
      this.localStorageFallback.set(prefixedKey, serialized)
      warnOnce(
        `saveLocalStorage:${prefixedKey}`,
        `saveLocalStorage("${key}") could not be persisted (browser storage full or blocked); kept in memory for this session.`,
        error,
      )
    }
  }

  /**
   * Undocumented internal API that opens Obsidian's "what's new" release-notes
   * screen. Opens Slatebase's own release notes (the `app:show-release-notes`
   * core command). Listed in `emulatedProperties` so `if (app.showReleaseNotes)`
   * feature-detection does not trip the generic "non-emulated" warning.
   */
  showReleaseNotes(): void {
    // Same screen as the `app:show-release-notes` core command.
    if (!this.commands.executeCommandById('app:show-release-notes')) {
      warnNoOp('App', 'showReleaseNotes', 'The release notes command is not registered yet.')
    }
  }

  /**
   * Saves binary data as an attachment, at the path the vault's attachment setting dictates
   * (`fileManager.getAvailablePathForAttachment`, which also picks a free name). Obsidian
   * resolves with the created file.
   */
  async saveAttachment(name: string, extension: string, data: ArrayBuffer): Promise<unknown> {
    const filename = extension ? `${name}.${extension}` : name;
    const path = await this.fileManager.getAvailablePathForAttachment(filename);
    return this.vault.createBinary(path, data);
  }

  /**
   * Obsidian's startup hook (undocumented): called once after the layout is restored, it opens
   * the default view. Plugins replace it to take over startup (Homepage: `app.runOpeningBehavior = …`).
   * The slot is shared by all plugins' AppShims — each has its own instance, but there is one
   * app — and `runVaultOpeningBehavior()` invokes it after a vault's plugins have loaded.
   * The default is intentionally empty: Slatebase restores tabs and panes itself
   * (`useWorkspaceRestore`), so there is nothing left for Obsidian's default to do.
   */
  get runOpeningBehavior(): (file?: unknown) => unknown {
    return openingBehavior ?? defaultOpeningBehavior
  }

  set runOpeningBehavior(handler: (file?: unknown) => unknown) {
    openingBehavior = typeof handler === 'function' ? handler : null
  }

  /**
   * viewRegistry — Obsidian-internal registry mapping a file extension to the
   * view type that opens it (undocumented; not in the public obsidian.d.ts).
   * Plugins read `app.viewRegistry.typeByExtension` to learn which file types
   * the app can actually open — notebook-navigator uses it to populate its
   * "supported files" filter, falling back to a hard-coded md/canvas/base/pdf
   * list when the registry is absent.
   *
   * Without a real object here the AppShim proxy handed back a truthy no-op
   * *function*, so `app.viewRegistry?.typeByExtension` resolved to `undefined`
   * and every file type beyond that fallback list (images, audio, video)
   * silently dropped out of the navigator's view, and the generic
   * "non-emulated" warning fired on every load.
   *
   * `typeByExtension` is a getter so it always reflects the current set of
   * plugin-registered extensions (see `file-view-registry.ts`) on top of the
   * built-in types Slatebase itself renders. Plugin registrations win over the
   * built-ins, matching real Obsidian where a plugin claiming an extension
   * replaces the default handler.
   */
  /**
   * statusBar — Obsidian-internal (`app.statusBar.containerEl`, not in the public d.ts). Smart Connections reads it to
   * find a status item it added earlier. `containerEl` is Slatebase's real status bar element, or `null` while it is
   * not mounted (plugins optional-chain it); it is looked up on every access because React owns the element.
   */
  readonly statusBar = {
    get containerEl(): HTMLElement | null {
      return document.querySelector<HTMLElement>('footer.status-bar')
    },
  }

  /** The workspace's view registry (views plugins registered through `registerView`); `null` without one. */
  private viewRegistrySource: ViewRegistry | null = null;
  private readonly detachedViewRegistryEvents: EventSurface = createEventSurface();

  readonly viewRegistry = {
    /**
     * View type -> view creator. Slatebase renders its built-in views itself, so this stays empty;
     * plugins such as Advanced Canvas wrap entries of it (`around(viewByType, { canvas })`)
     * and crash at startup when the map is missing. Views plugins register through `registerView`
     * are not copied here: `getViewCreatorByType()` reads them from the live registry.
     */
    viewByType: {} as Record<string, unknown>,
    /**
     * Creator of a view type, or `undefined` when none is registered (Obsidian-internal; plugins
     * call it directly or patch it for `isViewTypeRegistered`/`getLoadedViewOfType`). Entries a plugin
     * put into `viewByType` win, so a patched creator is seen, then the plugin-registered views.
     */
    getViewCreatorByType: (viewType: string): unknown => {
      const { viewByType } = this.viewRegistry;
      // Own keys only: a type named "constructor" or "toString" must not find an Object.prototype member.
      if (Object.hasOwn(viewByType, viewType) && viewByType[viewType] !== undefined) return viewByType[viewType];
      return this.viewRegistrySource?.getViewCreator(viewType);
    },
    get typeByExtension(): Record<string, string> {
      const map: Record<string, string> = { md: 'markdown', canvas: 'canvas', base: 'bases' }
      const addAll = (exts: readonly string[], viewType: string): void => {
        for (const ext of exts) map[ext.replace(/^\./, '').toLowerCase()] = viewType
      }
      addAll(IMAGE_EXTENSIONS, 'image')
      addAll(PDF_EXTENSIONS, 'pdf')
      addAll(AUDIO_EXTENSIONS, 'audio')
      addAll(VIDEO_EXTENSIONS, 'video')
      // Plugin-registered extensions win over the built-ins.
      Object.assign(map, getRegisteredExtensionTypeMap())
      return map
    },
    getTypeByExtension(extension: string): string | undefined {
      return this.typeByExtension[extension.replace(/^\./, '').toLowerCase()]
    },
    isExtensionRegistered(extension: string): boolean {
      return this.getTypeByExtension(extension) !== undefined
    },
    /**
     * Registers the extensions a view type opens. Like Obsidian, every extension is checked before
     * any is written, so a clash (a built-in such as `md` included) leaves the registry untouched.
     * The extensions belong to the calling plugin and go away when it unloads.
     */
    registerExtensions: (extensions: string[], viewType: string): void => {
      const taken = extensions.find((ext) => this.viewRegistry.isExtensionRegistered(ext));
      if (taken !== undefined) throw new Error(`Attempting to register an existing file extension "${taken}"`);
      registerExtensionsForPlugin(extensions, viewType, this.pluginId);
      this.viewRegistryEvents().trigger('extensions-updated');
    },
    /** Removes file extensions; one nobody registered is skipped. Always triggers `extensions-updated`, as Obsidian does. */
    unregisterExtensions: (extensions: string[]): void => {
      unregisterExtensions(extensions);
      this.viewRegistryEvents().trigger('extensions-updated');
    },
    /** Registers the creator for a view type. Throws when the type is taken, as Obsidian does. */
    registerView: (viewType: string, creator: (leaf: WorkspaceLeaf) => unknown): void => {
      if (this.viewRegistry.getViewCreatorByType(viewType) !== undefined) {
        throw new Error(`Attempting to register an existing view type "${viewType}"`);
      }
      const source = this.viewRegistrySource;
      if (!source) {
        warnNoOp('viewRegistry', 'registerView');
        return;
      }
      // ViewRegistry.registerView triggers `view-registered`; the plugin id lets unload remove the type again.
      source.registerView(viewType, creator, this.pluginId);
    },
    /** Registers a view type and the extensions that open in it. Nothing is written when either clashes. */
    registerViewWithExtensions: (extensions: string[], viewType: string, creator: (leaf: WorkspaceLeaf) => unknown): void => {
      if (this.viewRegistry.getViewCreatorByType(viewType) !== undefined) {
        throw new Error(`Attempting to register an existing view type "${viewType}"`);
      }
      const taken = extensions.find((ext) => this.viewRegistry.isExtensionRegistered(ext));
      if (taken !== undefined) throw new Error(`Attempting to register an existing file extension "${taken}"`);
      this.viewRegistry.registerView(viewType, creator);
      this.viewRegistry.registerExtensions(extensions, viewType);
    },
    /** Removes a view type; one that was never registered changes nothing. */
    unregisterView: (viewType: string): void => {
      this.viewRegistrySource?.unregisterView(viewType);
    },
    // `Events` surface, shared by all plugins through the view registry.
    on: (event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef => this.viewRegistryEvents().on(event, callback, context),
    off: (event: string, callback: (...args: unknown[]) => void): void => this.viewRegistryEvents().off(event, callback),
    offref: (ref: EventRef): void => this.viewRegistryEvents().offref(ref),
    trigger: (event: string, ...args: unknown[]): void => this.viewRegistryEvents().trigger(event, ...args),
  }

  /** Events of the shared view registry; a standalone surface while none is attached. */
  private viewRegistryEvents(): EventSurface {
    return this.viewRegistrySource?.events ?? this.detachedViewRegistryEvents;
  }

  /**
   * Register a plugin instance in the plugins map.
   * Makes the plugin accessible via `app.plugins.plugins[id]` and `app.plugins.getPlugin(id)`.
   *
   * @param id - The plugin ID
   * @param instance - The plugin instance to register
   */
  registerPlugin(id: string, instance: PluginInstance): void {
    this.pluginsMap[id] = instance;
    this.enabledPluginsSet.add(id);
    if (instance.manifest) {
      this.manifestsMap[id] = withPluginDir(instance.manifest);
    }
  }

  /**
   * Unregister a plugin instance from the plugins map.
   * Removes the plugin from both the plugins map and the enabledPlugins set.
   *
   * @param id - The plugin ID to unregister
   */
  unregisterPlugin(id: string): void {
    delete this.pluginsMap[id];
    // `manifests` keeps every installed plugin, also disabled ones (as in Obsidian).
    this.enabledPluginsSet.delete(id);
  }

  /**
   * Creates a Proxy-wrapped AppShim instance that intercepts non-emulated property access.
   *
   * Non-emulated property access:
   * - Returns `undefined` for property reads
   * - Returns a no-op function for method-like access (callers invoke it as a function)
   * - Logs a console.warn once per property name per plugin instance
   *
   * @param options - Configuration for the AppShim
   * @returns A Proxy-wrapped AppShim instance
   */
  static create(options: {
    vault: IVaultShim;
    workspace: IWorkspaceShim;
    metadataCache: IMetadataCacheShim;
    pluginId: string;
    commandRegistry?: ICommandRegistry;
    apiClient?: KeychainApiClient;
    vaultId?: string;
    viewRegistry?: ViewRegistry;
    pluginManager?: {
      loadManifests(): Promise<void>;
      requestSaveConfig(): Promise<void>;
      enablePlugin(pluginId: string): Promise<boolean>;
      disablePlugin(pluginId: string): Promise<void>;
      enablePluginAndSave(pluginId: string): Promise<void>;
      disablePluginAndSave(pluginId: string): Promise<void>;
    };
  }): AppShim & Record<string, unknown> {
    const instance = new AppShim(options);
    const wrapped = AppShim.wrapWithProxy(instance);
    appPluginIds.set(wrapped, options.pluginId);
    return wrapped;
  }

  /**
   * Wraps an existing AppShim instance with a Proxy for non-emulated API interception.
   *
   * @param instance - The AppShim instance to wrap
   * @returns The Proxy-wrapped instance
   */
  static wrapWithProxy(instance: AppShim): AppShim & Record<string, unknown> {
    const internals = createAppInternals();
    const emulatedProperties = new Set<string | symbol>([
      'saveAttachment',
      'vault',
      'workspace',
      'metadataCache',
      'fileManager',
      'plugins',
      'internalPlugins',
      'embedRegistry',
      'commands',
      'hotkeyManager',
      'loadLocalStorage',
      'saveLocalStorage',
      'keymap',
      'scope',
      'metadataTypeManager',
      'dom',
      'customCss',
      'getTheme',
      'changeTheme',
      'setTheme',
      'renderContext',
      'viewRegistry',
      'statusBar',
      'isMobile',
      'appId',
      'secretStorage',
      'setting',
      'showReleaseNotes',
      'runOpeningBehavior',
      'getAccentColor',
      'isDarkMode',
      // Internal/utility properties
      'pluginId',
      'pluginsMap',
      'enabledPluginsSet',
      'registerPlugin',
      'unregisterPlugin',
    ]);

    return new Proxy(instance, {
      get(target: AppShim, prop: string | symbol): unknown {
        // Internal members shared with the `window.app` stub (app-internals.ts).
        if (typeof prop === 'string' && Object.hasOwn(internals, prop)) {
          return Reflect.get(internals, prop, internals);
        }
        // Allow access to emulated properties directly. `target` (not the
        // Proxy) is passed as the receiver so getters run with `this` bound
        // to the real instance — see WorkspaceShim.wrapWithProxy for why a
        // proxy receiver here silently breaks getters that read un-allowlisted
        // private fields.
        if (emulatedProperties.has(prop)) {
          const value = Reflect.get(target, prop, target);
          if (typeof value === 'function') {
            return value.bind(target);
          }
          return value;
        }

        // Allow symbol properties (iterator, toStringTag, etc.) and standard object properties
        if (typeof prop === 'symbol') {
          return Reflect.get(target, prop, target);
        }

        // A callable `then` makes this object "thenable" — if the proxy is ever
        // returned from an async function or otherwise flows through a Promise,
        // the native Promise resolution algorithm sees a function here and calls
        // it as `then(resolve, reject)` instead of just settling with the proxy.
        // The no-op below never calls resolve/reject, so that await hangs
        // forever. Must stay a plain `undefined`, not fall into the generic
        // callable-no-op path below.
        if (prop === 'then') {
          return undefined;
        }

        // Real Object.prototype members (hasOwnProperty, toString, valueOf, …)
        // must pass through untouched — see isObjectPrototypeMember's doc comment.
        if (isObjectPrototypeMember(prop)) {
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value;
        }

        // Own data properties a plugin assigned itself (`app.nvOrig_showReleaseNotes = …`, a
        // saved original before monkey-patching) are real values — reading them back as a
        // gap no-op would silently break the plugin's own bookkeeping.
        if (Object.prototype.hasOwnProperty.call(target, prop)) {
          return Reflect.get(target, prop, target);
        }

        // Non-emulated property: record the gap and warn once per property name.
        if (recordGapRead('App', prop, target.pluginId)) {
          console.warn(
            `[AppShim] Plugin "${target.pluginId}" accessed non-emulated app property/method "${prop}". ` +
            `Slatebase returns a no-op function here, which is truthy — feature ` +
            `detection like \`if (app.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`
          );
        }

        // Return a callable no-op. This covers both property reads and method
        // calls, since a `get` trap cannot tell them apart. Invoking it is the
        // signal that the plugin actually depended on the API, so record that
        // separately from the read.
        // Invocation is recorded but not warned again — the read already warned
        // once, and the call count is queryable via the registry.
        return () => {
          recordGapCall('App', prop, target.pluginId);
          return undefined;
        };
      },
    }) as AppShim & Record<string, unknown>;
  }
}
