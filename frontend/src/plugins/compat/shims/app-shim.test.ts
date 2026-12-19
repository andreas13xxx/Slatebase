/* eslint-disable @typescript-eslint/no-unused-expressions */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { AppShim } from './app-shim';
import { getApiGaps } from '../api-gap-registry';
import { ViewRegistry } from '../view-registry';
import type {
  IVaultShim,
  IWorkspaceShim,
  IMetadataCacheShim,
  PluginInstance,
} from '../types';

/** Creates a minimal mock VaultShim */
function createMockVaultShim(): IVaultShim {
  return {
    read: vi.fn().mockResolvedValue('content'),
    modify: vi.fn().mockResolvedValue(undefined),
    create: vi.fn().mockResolvedValue({ path: 'new.md', name: 'new.md', basename: 'new', extension: 'md', stat: { mtime: 0, ctime: 0, size: 0 }, parent: null }),
    delete: vi.fn().mockResolvedValue(undefined),
    getAbstractFileByPath: vi.fn().mockReturnValue(null),
    getMarkdownFiles: vi.fn().mockReturnValue([]),
    getFiles: vi.fn().mockReturnValue([]),
    getName: vi.fn().mockReturnValue('TestVault'),
    on: vi.fn().mockReturnValue({ id: '1', event: 'test', callback: () => {} }),
    off: vi.fn(),
    trigger: vi.fn(),
  };
}

/** Creates a minimal mock WorkspaceShim */
function createMockWorkspaceShim(): IWorkspaceShim {
  return {
    getActiveFile: vi.fn().mockReturnValue(null),
    on: vi.fn().mockReturnValue({ id: '1', event: 'test', callback: () => {} }),
    off: vi.fn(),
    trigger: vi.fn(),
  };
}

/** Creates a minimal mock MetadataCacheShim */
function createMockMetadataCacheShim(): IMetadataCacheShim {
  return {
    getFileCache: vi.fn().mockReturnValue(null),
    getFirstLinkpathDest: vi.fn().mockReturnValue(null),
    resolvedLinks: {},
    on: vi.fn().mockReturnValue({ id: '1', event: 'test', callback: () => {} }),
    off: vi.fn(),
    trigger: vi.fn(),
  };
}

/** Creates a minimal mock PluginInstance */
function createMockPluginInstance(id: string): PluginInstance {
  return {
    manifest: { id, name: `Plugin ${id}`, version: '1.0.0' },
    app: {} as unknown as PluginInstance['app'],
    onload: vi.fn(),
    onunload: vi.fn(),
    loadData: vi.fn().mockResolvedValue(null),
    saveData: vi.fn().mockResolvedValue(undefined),
    addCommand: vi.fn(),
    registerEvent: vi.fn(),
  };
}

describe('AppShim', () => {
  let vault: IVaultShim;
  let workspace: IWorkspaceShim;
  let metadataCache: IMetadataCacheShim;

  beforeEach(() => {
    vault = createMockVaultShim();
    workspace = createMockWorkspaceShim();
    metadataCache = createMockMetadataCacheShim();
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('should expose vault, workspace, metadataCache properties', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(app.vault).toBe(vault);
      // workspace is wrapped (scopeForPlugin) so `on`/`onLayoutReady` calls get
      // tagged with this plugin's id — not the same reference, but delegates
      // to the same underlying mock.
      expect(app.workspace).not.toBe(workspace);
      app.workspace.getActiveFile();
      expect(workspace.getActiveFile).toHaveBeenCalled();
      expect(app.metadataCache).toBe(metadataCache);
    });

    it('should expose plugins property with empty initial state', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(app.plugins.plugins).toEqual({});
      expect(app.plugins.enabledPlugins).toEqual(new Set());
      expect(app.plugins.getPlugin('nonexistent')).toBeUndefined();
    });
  });

  describe('plugins property', () => {
    it('should register a plugin', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const plugin = createMockPluginInstance('my-plugin');

      app.registerPlugin('my-plugin', plugin);

      expect(app.plugins.plugins['my-plugin']).toBe(plugin);
      expect(app.plugins.enabledPlugins.has('my-plugin')).toBe(true);
      expect(app.plugins.getPlugin('my-plugin')).toBe(plugin);
    });

    it('should unregister a plugin', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const plugin = createMockPluginInstance('my-plugin');

      app.registerPlugin('my-plugin', plugin);
      app.unregisterPlugin('my-plugin');

      expect(app.plugins.plugins['my-plugin']).toBeUndefined();
      expect(app.plugins.enabledPlugins.has('my-plugin')).toBe(false);
      expect(app.plugins.getPlugin('my-plugin')).toBeUndefined();
    });

    it('should handle multiple plugins', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const pluginA = createMockPluginInstance('plugin-a');
      const pluginB = createMockPluginInstance('plugin-b');

      app.registerPlugin('plugin-a', pluginA);
      app.registerPlugin('plugin-b', pluginB);

      expect(app.plugins.enabledPlugins.size).toBe(2);
      expect(app.plugins.getPlugin('plugin-a')).toBe(pluginA);
      expect(app.plugins.getPlugin('plugin-b')).toBe(pluginB);
    });

    it('should handle unregistering a non-existent plugin gracefully', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(() => app.unregisterPlugin('nonexistent')).not.toThrow();
    });
  });

  describe('plugins.loadManifests() / plugins.requestSaveConfig()', () => {
    it('warns once and resolves when no pluginManager was supplied', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      await expect(app.plugins.loadManifests()).resolves.toBeUndefined();
      await expect(app.plugins.requestSaveConfig()).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    it('delegates to the supplied pluginManager callbacks', async () => {
      const loadManifests = vi.fn().mockResolvedValue(undefined);
      const requestSaveConfig = vi.fn().mockResolvedValue(undefined);
      const app = new AppShim({
        vault, workspace, metadataCache, pluginId: 'test-plugin',
        pluginManager: { loadManifests, requestSaveConfig },
      });

      await app.plugins.loadManifests();
      await app.plugins.requestSaveConfig();

      expect(loadManifests).toHaveBeenCalledOnce();
      expect(requestSaveConfig).toHaveBeenCalledOnce();
    });
  });

  describe('plugins.getPluginFolder() / enablePlugin() / disablePlugin()', () => {
    it('returns the plugin folder inside the config dir', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      expect(app.plugins.getPluginFolder()).toBe('.obsidian/plugins');
    });

    it('delegates to the plugin manager without persisting', async () => {
      const enablePlugin = vi.fn().mockResolvedValue(true);
      const disablePlugin = vi.fn().mockResolvedValue(undefined);
      const app = new AppShim({
        vault, workspace, metadataCache, pluginId: 'test-plugin',
        pluginManager: {
          loadManifests: vi.fn(), requestSaveConfig: vi.fn(),
          enablePlugin, disablePlugin,
          enablePluginAndSave: vi.fn(), disablePluginAndSave: vi.fn(),
        },
      });
      await app.plugins.disablePlugin('p');
      await expect(app.plugins.enablePlugin('p')).resolves.toBe(true);
      expect(disablePlugin).toHaveBeenCalledWith('p');
      expect(enablePlugin).toHaveBeenCalledWith('p');
    });

    it('gives registered manifests a dir and keeps them after unregister', () => {
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      app.registerPlugin('my-plugin', createMockPluginInstance('my-plugin'));
      expect(app.plugins.manifests['my-plugin']?.dir).toBe('.obsidian/plugins/my-plugin');
      app.unregisterPlugin('my-plugin');
      expect(app.plugins.manifests['my-plugin']).toBeDefined();
    });
  });

  describe('plugins.enablePluginAndSave() / plugins.disablePluginAndSave()', () => {
    it('warns once and resolves when no pluginManager was supplied', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      await expect(app.plugins.enablePluginAndSave('other-plugin')).resolves.toBeUndefined();
      await expect(app.plugins.disablePluginAndSave('other-plugin')).resolves.toBeUndefined();
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    it('delegates to the supplied pluginManager callbacks with the target plugin id', async () => {
      const enablePluginAndSave = vi.fn().mockResolvedValue(undefined);
      const disablePluginAndSave = vi.fn().mockResolvedValue(undefined);
      const app = new AppShim({
        vault, workspace, metadataCache, pluginId: 'test-plugin',
        pluginManager: {
          loadManifests: vi.fn().mockResolvedValue(undefined),
          requestSaveConfig: vi.fn().mockResolvedValue(undefined),
          enablePluginAndSave,
          disablePluginAndSave,
        },
      });

      await app.plugins.enablePluginAndSave('other-plugin');
      await app.plugins.disablePluginAndSave('other-plugin');

      expect(enablePluginAndSave).toHaveBeenCalledOnce();
      expect(enablePluginAndSave).toHaveBeenCalledWith('other-plugin');
      expect(disablePluginAndSave).toHaveBeenCalledOnce();
      expect(disablePluginAndSave).toHaveBeenCalledWith('other-plugin');
    });
  });

  describe('Proxy-based non-emulated access', () => {
    it('should return no-op function for non-emulated property access', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      const result = (app as Record<string, unknown>)['someUnknownProp'];

      expect(typeof result).toBe('function');
      expect((result as () => unknown)()).toBeUndefined();
      expect(warnSpy).toHaveBeenCalledOnce();
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('test-plugin')
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('someUnknownProp')
      );
    });

    it('should log warning only once per property name', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      // Access same property multiple times
      (app as Record<string, unknown>)['unknownMethod'];
      (app as Record<string, unknown>)['unknownMethod'];
      (app as Record<string, unknown>)['unknownMethod'];

      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('should log separate warnings for different property names', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      (app as Record<string, unknown>)['propA'];
      (app as Record<string, unknown>)['propB'];

      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    it('should not log warnings for emulated properties', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      // Access emulated properties
      const v = app.vault;
      const w = app.workspace;
      const mc = app.metadataCache;
      const p = app.plugins;

      expect(warnSpy).not.toHaveBeenCalled();
      expect(v).toBe(vault);
      // workspace is wrapped (scopeForPlugin) — see note above.
      expect(w).not.toBe(workspace);
      w.getActiveFile();
      expect(workspace.getActiveFile).toHaveBeenCalled();
      expect(mc).toBe(metadataCache);
      expect(p).toBeDefined();
    });

    it('should allow registerPlugin/unregisterPlugin through proxy', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const plugin = createMockPluginInstance('my-plugin');

      app.registerPlugin('my-plugin', plugin);
      expect(app.plugins.getPlugin('my-plugin')).toBe(plugin);

      app.unregisterPlugin('my-plugin');
      expect(app.plugins.getPlugin('my-plugin')).toBeUndefined();
    });

    it('should include plugin ID in warning message', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'custom-plugin-id' });

      (app as Record<string, unknown>)['nonExistent'];

      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('custom-plugin-id')
      );
    });

    it('should not trigger warnings for symbol properties', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      // Symbol access should pass through without warning
      const sym = Symbol('test');
      (app as unknown as Record<symbol, unknown>)[sym];

      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('create static method', () => {
    it('should return a proxied AppShim instance', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(app).toBeDefined();
      expect(app.vault).toBe(vault);
      // workspace is wrapped (scopeForPlugin) — see note above.
      expect(app.workspace).not.toBe(workspace);
      app.workspace.getActiveFile();
      expect(workspace.getActiveFile).toHaveBeenCalled();
      expect(app.metadataCache).toBe(metadataCache);
    });

    it('should allow normal vault operations through the proxy', async () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      const name = app.vault.getName();
      expect(name).toBe('TestVault');
      expect(vault.getName).toHaveBeenCalled();
    });
  });

  describe('per-plugin warning isolation', () => {
    it('should track warnings independently per AppShim instance', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const app1 = AppShim.create({ vault, workspace, metadataCache, pluginId: 'plugin-a' });
      const app2 = AppShim.create({ vault, workspace, metadataCache, pluginId: 'plugin-b' });

      // Both instances access the same non-emulated property
      (app1 as Record<string, unknown>)['sharedProp'];
      (app2 as Record<string, unknown>)['sharedProp'];

      // Each instance should log its own warning
      expect(warnSpy).toHaveBeenCalledTimes(2);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('plugin-a'));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('plugin-b'));
    });
  });
  describe('loadLocalStorage / saveLocalStorage', () => {
    function createApp(): AppShim {
      return new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
    }

    beforeEach(() => {
      localStorage.clear();
    });

    it('round-trips objects as objects (Templater local settings)', () => {
      const app = createApp();
      app.saveLocalStorage('templater-local-settings', { enable_system_commands: true });

      expect(app.loadLocalStorage('templater-local-settings')).toEqual({ enable_system_commands: true });
    });

    it('round-trips booleans and strings', () => {
      const app = createApp();
      app.saveLocalStorage('flag', false);
      app.saveLocalStorage('text', 'hello');

      expect(app.loadLocalStorage('flag')).toBe(false);
      expect(app.loadLocalStorage('text')).toBe('hello');
    });

    it('returns null for missing keys and after clearing with null', () => {
      const app = createApp();
      expect(app.loadLocalStorage('missing')).toBeNull();

      app.saveLocalStorage('key', 1);
      app.saveLocalStorage('key', null);
      expect(app.loadLocalStorage('key')).toBeNull();
    });

    it('returns legacy non-JSON entries as raw strings', () => {
      localStorage.setItem('slatebase-vault-TestVault-legacy', 'not json {');

      expect(createApp().loadLocalStorage('legacy')).toBe('not json {');
    });

    it('keeps the value in memory when localStorage.setItem throws, without throwing', () => {
      const app = createApp();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });

      expect(() => app.saveLocalStorage('quota-key', { a: 1 })).not.toThrow();
      expect(app.loadLocalStorage('quota-key')).toEqual({ a: 1 });
    });

    it('prefers the in-memory value over a stale stored entry after a failed save', () => {
      const app = createApp();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      app.saveLocalStorage('stale-key', { v: 1 });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });
      app.saveLocalStorage('stale-key', { v: 2 });

      expect(app.loadLocalStorage('stale-key')).toEqual({ v: 2 });
    });

    it('drops the fallback once storage accepts the key again', () => {
      const app = createApp();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
        throw new DOMException('quota', 'QuotaExceededError');
      });
      app.saveLocalStorage('recover-key', { v: 1 });
      app.saveLocalStorage('recover-key', { v: 2 });
      setItem.mockRestore();

      expect(app.loadLocalStorage('recover-key')).toEqual({ v: 2 });
      expect(localStorage.getItem('slatebase-vault-TestVault-recover-key')).toBe('{"v":2}');
    });

    it('does not throw when getItem or removeItem throw', () => {
      const app = createApp();
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('blocked');
      });

      expect(app.loadLocalStorage('any')).toBeNull();
      expect(() => app.saveLocalStorage('any', null)).not.toThrow();
    });
  });

  describe('viewRegistry view creators', () => {
    it('getViewCreatorByType returns the creator a plugin registered, undefined otherwise', () => {
      const registry = new ViewRegistry();
      const creator = (): unknown => ({});
      registry.registerView('kanban', creator, 'kanban-plugin');
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin', viewRegistry: registry });

      expect(app.viewRegistry.getViewCreatorByType('kanban')).toBe(creator);
      expect(app.viewRegistry.getViewCreatorByType('unknown')).toBeUndefined();
    });

    it('prefers a creator a plugin patched into viewByType', () => {
      const registry = new ViewRegistry();
      registry.registerView('canvas', () => ({}), 'p');
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin', viewRegistry: registry });
      const patched = (): unknown => ({});
      app.viewRegistry.viewByType['canvas'] = patched;

      expect(app.viewRegistry.getViewCreatorByType('canvas')).toBe(patched);
    });

    it('does not report Object.prototype members as view types', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin', viewRegistry: new ViewRegistry() });

      expect(app.viewRegistry.getViewCreatorByType('constructor')).toBeUndefined();
    });

    it('answers undefined for every type when no view registry is attached', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(app.viewRegistry.getViewCreatorByType('kanban')).toBeUndefined();
    });
  });

  describe('viewRegistry registration API', () => {
    const creator = (): unknown => ({});

    it('registerView registers for the calling plugin, triggers view-registered and throws on a taken type', () => {
      const registry = new ViewRegistry();
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'kanban-plugin', viewRegistry: registry });
      const registered = vi.fn();
      app.viewRegistry.on('view-registered', registered);

      app.viewRegistry.registerView('kanban', creator);

      expect(registry.getViewCreator('kanban')).toBe(creator);
      expect(registry.getPluginIdForView('kanban')).toBe('kanban-plugin');
      expect(registered).toHaveBeenCalledWith('kanban');
      expect(() => app.viewRegistry.registerView('kanban', creator)).toThrow('Attempting to register an existing view type "kanban"');
    });

    it('unregisterView removes the type, triggers view-unregistered once, and ignores an unknown type', () => {
      const registry = new ViewRegistry();
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'p', viewRegistry: registry });
      const unregistered = vi.fn();
      app.viewRegistry.on('view-unregistered', unregistered);
      app.viewRegistry.registerView('kanban', creator);

      app.viewRegistry.unregisterView('kanban');
      app.viewRegistry.unregisterView('kanban');

      expect(registry.hasViewType('kanban')).toBe(false);
      expect(unregistered).toHaveBeenCalledTimes(1);
      expect(unregistered).toHaveBeenCalledWith('kanban');
    });

    it('events are shared between the AppShims of different plugins', () => {
      const registry = new ViewRegistry();
      const a = AppShim.create({ vault, workspace, metadataCache, pluginId: 'a', viewRegistry: registry });
      const b = AppShim.create({ vault, workspace, metadataCache, pluginId: 'b', viewRegistry: registry });
      const registered = vi.fn();
      const ref = a.viewRegistry.on('view-registered', registered);

      b.viewRegistry.registerView('x', creator);
      a.viewRegistry.offref(ref);
      b.viewRegistry.registerView('y', creator);

      expect(registered).toHaveBeenCalledTimes(1);
    });

    it('registerExtensions maps the extensions, owns them for the plugin and triggers extensions-updated', async () => {
      const { unregisterExtensionsForPlugin } = await import('../file-view-registry');
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'ext-plugin', viewRegistry: new ViewRegistry() });
      const updated = vi.fn();
      app.viewRegistry.on('extensions-updated', updated);
      try {
        app.viewRegistry.registerExtensions(['zzfoo', '.zzbar'], 'zz-view');

        expect(app.viewRegistry.typeByExtension['zzfoo']).toBe('zz-view');
        expect(app.viewRegistry.typeByExtension['zzbar']).toBe('zz-view');
        expect(updated).toHaveBeenCalledTimes(1);

        app.viewRegistry.unregisterExtensions(['zzfoo', 'never-registered']);
        expect(app.viewRegistry.isExtensionRegistered('zzfoo')).toBe(false);
        expect(app.viewRegistry.isExtensionRegistered('zzbar')).toBe(true);
        expect(updated).toHaveBeenCalledTimes(2);
      } finally {
        unregisterExtensionsForPlugin('ext-plugin');
      }
    });

    it('registerExtensions throws on a taken extension and writes none of the batch', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'ext-plugin', viewRegistry: new ViewRegistry() });

      expect(() => app.viewRegistry.registerExtensions(['zznew', 'md'], 'zz-view')).toThrow('Attempting to register an existing file extension "md"');
      expect(app.viewRegistry.isExtensionRegistered('zznew')).toBe(false);
    });

    it('registerViewWithExtensions registers both, and a clash leaves both untouched', async () => {
      const { unregisterExtensionsForPlugin } = await import('../file-view-registry');
      const registry = new ViewRegistry();
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'combo', viewRegistry: registry });
      try {
        expect(() => app.viewRegistry.registerViewWithExtensions(['zzcombo', 'md'], 'combo-view', creator)).toThrow('"md"');
        expect(registry.hasViewType('combo-view')).toBe(false);
        expect(app.viewRegistry.isExtensionRegistered('zzcombo')).toBe(false);

        app.viewRegistry.registerViewWithExtensions(['zzcombo'], 'combo-view', creator);
        expect(registry.hasViewType('combo-view')).toBe(true);
        expect(app.viewRegistry.typeByExtension['zzcombo']).toBe('combo-view');
      } finally {
        unregisterExtensionsForPlugin('combo');
      }
    });

    it('registerView without an attached registry warns instead of failing silently', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      app.viewRegistry.registerView('kanban', creator);

      expect(warnSpy).toHaveBeenCalled();
      expect(app.viewRegistry.getViewCreatorByType('kanban')).toBeUndefined();
    });

    it('unloading a plugin removes its views and fires view-unregistered', () => {
      const registry = new ViewRegistry();
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'gone', viewRegistry: registry });
      const unregistered = vi.fn();
      registry.events.on('view-unregistered', unregistered);
      app.viewRegistry.registerView('kanban', creator);

      registry.unregisterAllForPlugin('gone');

      expect(unregistered).toHaveBeenCalledWith('kanban');
    });
  });

  describe('viewRegistry', () => {
    it('is a real object (not the gap no-op) with a typeByExtension map', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      // The whole point: `if (app.viewRegistry)` must not trip the gap warning,
      // and `?.typeByExtension` must resolve to a real object, not undefined.
      expect(app.viewRegistry).toBeTypeOf('object');
      expect(app.viewRegistry.typeByExtension).toBeTypeOf('object');
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('typeByExtension maps the built-in file types Slatebase renders', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const map = app.viewRegistry.typeByExtension;

      expect(map['md']).toBe('markdown');
      expect(map['canvas']).toBe('canvas');
      expect(map['base']).toBe('bases');
      expect(map['png']).toBe('image');
      expect(map['pdf']).toBe('pdf');
      expect(map['mp3']).toBe('audio');
      expect(map['mp4']).toBe('video');
      // keys are extension-only (no dot), matching Obsidian
      expect(Object.keys(map).every((k) => !k.startsWith('.'))).toBe(true);
    });

    it('getTypeByExtension / isExtensionRegistered tolerate a leading dot and casing', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });

      expect(app.viewRegistry.getTypeByExtension('.PNG')).toBe('image');
      expect(app.viewRegistry.isExtensionRegistered('md')).toBe(true);
      expect(app.viewRegistry.isExtensionRegistered('nope')).toBe(false);
    });

    it('reflects plugin-registered extensions, which win over the built-ins', async () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const { registerExtensionsForPlugin, unregisterExtensionsForPlugin } = await import('../file-view-registry');
      try {
        registerExtensionsForPlugin(['excalidraw'], 'excalidraw-view', 'excalidraw');
        expect(app.viewRegistry.typeByExtension['excalidraw']).toBe('excalidraw-view');
        expect(app.viewRegistry.isExtensionRegistered('excalidraw')).toBe(true);
      } finally {
        unregisterExtensionsForPlugin('excalidraw');
      }
    });
  });

  describe('metadataTypeManager through the plugin-facing proxy', () => {
    it('resolves widgets and type info (Nested Properties needs getWidget/getTypeInfo)', () => {
      const app = AppShim.wrapWithProxy(new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' }));
      const mgr = app.metadataTypeManager;
      expect(mgr.getWidget('text')?.type).toBe('text');
      expect(mgr.getWidget('nope')?.type).toBe('unknown');
      expect(mgr.getTypeInfo('x', 5).inferred?.type).toBe('number');
      expect(mgr.getTypeInfo('x', { a: 1 }).inferred?.type).toBe('unknown');
      mgr.setType('x', 'date');
      expect(mgr.getAssignedWidget('x')).toBe('date');
      expect(mgr.getTypeInfo('x', 'a').expected?.type).toBe('date');
      mgr.unsetType('x');
      expect(mgr.getAssignedWidget('x')).toBeNull();
    });

    it('treats prototype names as ordinary, unknown keys', () => {
      const app = AppShim.wrapWithProxy(new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' }));
      const mgr = app.metadataTypeManager;
      expect(mgr.getWidget('constructor')?.type).toBe('unknown');
      expect(mgr.getPropertyInfo('constructor')).toBeUndefined();
      expect(mgr.getAssignedWidget('toString')).toBeNull();
      mgr.setType('x', 'toString');
      expect(mgr.getAssignedWidget('x')).toBeNull();
    });
  });

  describe('theme helpers through the plugin-facing proxy', () => {
    afterEach(() => {
      document.documentElement.removeAttribute('data-theme');
    });

    it('isDarkMode() follows the displayed theme', () => {
      const app = AppShim.wrapWithProxy(new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' }));
      document.documentElement.setAttribute('data-theme', 'dark');
      expect(app.isDarkMode()).toBe(true);
      document.documentElement.setAttribute('data-theme', 'light');
      expect(app.isDarkMode()).toBe(false);
    });

    it('getAccentColor() reaches the real implementation instead of the gap no-op', () => {
      const app = AppShim.wrapWithProxy(new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' }));
      expect(typeof app.getAccentColor()).toBe('string');
    });

    it('renderContext is a real RenderContext (not the gap no-op) whose onOpenNote opens the link', async () => {
      const { installObsidianGlobals } = await import('../install-globals');
      installObsidianGlobals();
      const openLinkText = vi.fn().mockResolvedValue(undefined);
      const ws = { ...workspace, openLinkText } as unknown as IWorkspaceShim;
      const app = AppShim.wrapWithProxy(new AppShim({ vault, workspace: ws, metadataCache, pluginId: 'test-plugin' }));
      const ctx = app.renderContext as { onOpenNote?: (p: string) => void; hoverPopover: unknown };
      expect(typeof ctx).toBe('object');
      expect(ctx.hoverPopover).toBeNull();
      expect(app.renderContext).toBe(ctx);
      ctx.onOpenNote?.('Note.md');
      expect(openLinkText).toHaveBeenCalledWith('Note.md', '');
    });
  });

  describe('theme and DOM handles', () => {
    it('exposes dom, customCss and getTheme without a gap warning', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      expect(app.dom.appContainerEl).toBeInstanceOf(HTMLElement);
      expect(app.customCss.theme).toBe('');
      expect(app.customCss.enabledSnippets).toBeInstanceOf(Set);
      document.documentElement.setAttribute('data-theme', 'dark');
      expect(app.getTheme()).toBe('obsidian');
      document.documentElement.setAttribute('data-theme', 'light');
      expect(app.getTheme()).toBe('moonstone');
      document.documentElement.removeAttribute('data-theme');
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('emulates setTheme as the same visible no-op as changeTheme (Minimal Settings)', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      expect(typeof app.setTheme).toBe('function');
      app.setTheme();
      expect(getApiGaps().some((g) => g.property === 'setTheme')).toBe(false);
      warnSpy.mockRestore();
    });

    it('records non-emulated dom/customCss members as gaps instead of returning undefined', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const missing = (app.customCss as unknown as Record<string, unknown>)['getSnippetPath'];
      expect(typeof missing).toBe('function');
      expect((missing as () => unknown)()).toBeUndefined();
      expect((app.dom as unknown as Record<string, unknown>)['then']).toBeUndefined();
      expect(typeof (app.dom as unknown as Record<string, unknown>)['workspaceTabsEl']).toBe('function');
      expect(warnSpy).toHaveBeenCalled();
    });

    it('lists applied snippets', () => {
      const app = AppShim.create({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      const style = document.createElement('style');
      style.setAttribute('data-snippet-id', 'mine');
      document.head.appendChild(style);
      expect(app.customCss.snippets).toContain('mine');
      expect(app.customCss.enabledSnippets.has('mine')).toBe(true);
      style.remove();
    });
  });

  describe('secretStorage without a vault keychain', () => {
    it('refuses a write instead of pretending it was stored', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const app = new AppShim({ vault, workspace, metadataCache, pluginId: 'test-plugin' });
      app.secretStorage.setSecret('token', 'abc');
      await new Promise((r) => setTimeout(r, 0));
      expect(app.secretStorage.getSecret('token')).toBeNull();
      expect(warn).toHaveBeenCalled();
    });
  });
});
