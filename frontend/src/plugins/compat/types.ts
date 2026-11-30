import type { WorkspaceLeaf } from './view-registry'
import type { Command } from './command-registry'

/**
 * EventRef — Reference to a registered event listener.
 * Used for tracking and deregistering event subscriptions.
 */
export interface EventRef {
  id: string;
  event: string;
  callback: (...args: unknown[]) => void;
}

/**
 * IEventEmitter — Obsidian-compatible event emitter interface.
 * Provides synchronous dispatch in registration order with exception isolation.
 */
export interface IEventEmitter {
  on(event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef;
  off(event: string, callback: (...args: unknown[]) => void): void;
  trigger(event: string, ...args: unknown[]): void;
  offref(ref: EventRef): void;
  removeAllListeners(): void;
}

/**
 * IWorkspaceShim — Obsidian Workspace API emulation interface.
 * Provides active file tracking, event emission, leaf management, view management,
 * and no-op stubs for non-emulated methods.
 */
export interface IWorkspaceShim {
  // ─── Existing Methods ──────────────────────────────────────────────────────

  /** Returns the currently active TFile, or null if no file tab is active. */
  getActiveFile(): TFile | null;
  /** Register an event listener, optionally binding `this` for the callback. */
  on(event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef;
  /** Unregister an event listener. */
  off(event: string, callback: (...args: unknown[]) => void): void;
  /** Emit an event with the given arguments. */
  trigger(event: string, ...args: unknown[]): void;

  // ─── Leaf Management ───────────────────────────────────────────────────────

  /** Get or create a workspace leaf. Pass `true` to force a new leaf (tab). */
  getLeaf(newLeaf?: boolean | string): WorkspaceLeaf;
  /** Get or create a leaf in the right sidebar (Context Panel). */
  getRightLeaf(split?: boolean): WorkspaceLeaf;
  /** Get or create a leaf in the left sidebar (rendered in Context Panel). */
  getLeftLeaf(split?: boolean): WorkspaceLeaf;
  /** Get-or-create a leaf of the given view type in a sidebar (since 1.7.2). */
  ensureSideLeaf(
    viewType: string,
    side: Side,
    options?: { active?: boolean; reveal?: boolean; split?: boolean; state?: Record<string, unknown> },
  ): Promise<WorkspaceLeaf>;
  /** Returns the currently active leaf, or null if none is active. */
  getActiveLeaf(): WorkspaceLeaf | null;
  /** Set the given leaf as the active leaf (activates the associated tab). */
  setActiveLeaf(leaf: WorkspaceLeaf): void;
  /** Deprecated alias of `getLeaf(false)` (reuses an idle leaf). */
  getUnpinnedLeaf(): WorkspaceLeaf;
  /** Reveal a leaf by activating its tab or sidebar section. */
  revealLeaf(leaf: WorkspaceLeaf): void;
  /** Create a new leaf by splitting an existing leaf into a real pane (new tab without a pane host). */
  createLeafBySplit(leaf: WorkspaceLeaf): WorkspaceLeaf;
  /** Split the active leaf into a real pane (new tab without a pane host). */
  splitActiveLeaf(): WorkspaceLeaf;
  /** The pane tree as Obsidian layout JSON (split/tabs/leaf nodes, one leaf per tab). */
  getLayout(): Record<string, unknown>;
  /** All leaves in a linked-view group (`leaf.setGroup()`). */
  getGroupLeaves(group: string): WorkspaceLeaf[];

  // ─── View Management ───────────────────────────────────────────────────────

  /** Register a view type with its factory function. */
  registerView(viewType: string, creator: (leaf: WorkspaceLeaf) => unknown): void;
  /** Get all leaves whose view matches the given view type. */
  getLeavesOfType(viewType: string): WorkspaceLeaf[];
  /** Detach (close) all leaves of the given view type. */
  detachLeavesOfType(viewType: string): void;
  /** Get the active view if it is an instance of the given class, or null. */
  getActiveViewOfType<T>(viewClass: new (...args: unknown[]) => T): T | null;
  /** Get the active leaf's view if it is a FileView, or null. */
  getActiveFileView(): unknown;
  /** Iterate over all active leaves (main area and sidebar). */
  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => void): void;
  /** Iterate over root leaves only (main area tabs, not sidebar). */
  iterateRootLeaves(callback: (leaf: WorkspaceLeaf) => void): void;
  /** Iterate over legacy CM5 editor instances. No-op — Slatebase's editor is CM6-only. */
  iterateCodeMirrors(callback: (cm: unknown) => void): void;

  // ─── Link Navigation ───────────────────────────────────────────────────────

  /** Resolve and open a wikilink target in a tab. */
  openLinkText(linkText: string, sourcePath: string): Promise<void>;

  /** Request saving the workspace layout. No-op in Slatebase. */
  requestSaveLayout(): void;

  /** Execute a callback when the workspace layout is ready. */
  onLayoutReady(callback: () => void): void;
}

// ─── Obsidian-compatible data models ───────────────────────────────────────────

/**
 * DataWriteOptions — optional metadata for vault write operations (Obsidian
 * 1.4.4+). Slatebase accepts these so plugins passing them don't hit an arity
 * mismatch, but does not persist custom mtime/ctime — the backend always
 * stamps writes with the actual write time.
 */
export interface DataWriteOptions {
  mtime?: number;
  ctime?: number;
}

/**
 * IVaultShim — Obsidian-compatible Vault interface subset.
 */
export interface IVaultShim {
  read(file: TFile): Promise<string>;
  modify(file: TFile, content: string, options?: DataWriteOptions): Promise<void>;
  create(path: string, content?: string): Promise<TFile>;
  createBinary(path: string, data: ArrayBuffer): Promise<TFile>;
  createFolder(path: string): Promise<TFolder>;
  delete(file: TAbstractFile): Promise<void>;
  rename(file: TAbstractFile, newPath: string): Promise<void>;
  trash(file: TAbstractFile, system?: boolean): Promise<void>;
  getAbstractFileByPath(path: string): TAbstractFile | null;
  getMarkdownFiles(): TFile[];
  getFiles(): TFile[];
  getAllLoadedFiles(): TAbstractFile[];
  getRoot(): TFolder;
  getName(): string;
  getConfig(key: string): unknown;
  setConfig(key: string, value: unknown): Promise<void>;
  on(event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef;
  off(event: string, callback: (...args: unknown[]) => void): void;
  trigger(event: string, ...args: unknown[]): void;
}

/**
 * TFile — Obsidian-compatible file representation.
 */
export interface TFile {
  path: string;
  name: string;
  basename: string;
  extension: string;
  stat: { mtime: number; ctime: number; size: number };
  parent: TFolder | null;
}

/**
 * TFolder — Obsidian-compatible folder representation.
 */
export interface TFolder {
  path: string;
  name: string;
  children: TAbstractFile[];
  parent: TFolder | null;
  isRoot(): boolean;
}

/**
 * TAbstractFile — Union of TFile and TFolder.
 */
export type TAbstractFile = TFile | TFolder;

/** Frontmatter value (obsidian.d.ts 1.14). */
export type FrontmatterValue =
  | string | number | boolean | undefined | null
  | { [key: string]: FrontmatterValue }
  | Array<FrontmatterValue>;

/** Sidedock selector (1.14): 'primary' = left, 'secondary' = right. */
export type Side = 'primary' | 'secondary' | 'left' | 'right';

// ─── Metadata Cache types ──────────────────────────────────────────────────────

/**
 * Pos — Position range in a document.
 */
export interface Pos {
  start: { line: number; col: number; offset: number };
  end: { line: number; col: number; offset: number };
}

/**
 * LinkCache — A resolved link entry from a document.
 */
export interface LinkCache {
  link: string;
  displayText?: string;
  position: Pos;
  original: string;
}

/**
 * TagCache — A tag entry from a document.
 */
export interface TagCache {
  tag: string;
  position: Pos;
}

/**
 * HeadingCache — A heading entry from a document.
 */
export interface HeadingCache {
  heading: string;
  level: number;
  position: Pos;
}

/**
 * EmbedCache — An embed entry from a document.
 */
export interface EmbedCache {
  link: string;
  displayText?: string;
  position: Pos;
  original: string;
}

/**
 * SectionCache — A root-level block section in the document.
 */
export interface SectionCache {
  type: string;
  position: Pos;
  id?: string;
}

/**
 * ListItemCache — A list item entry from a document.
 */
export interface ListItemCache {
  position: Pos;
  parent: number;
  task?: string;
  id?: string;
}

/**
 * BlockCache — A block ID reference from a document.
 */
export interface BlockCache {
  id: string;
  position: Pos;
}

/**
 * CachedMetadata — Parsed metadata for a single file.
 * Contains frontmatter, links, tags, headings, embeds, sections, listItems, and blocks.
 */
export interface CachedMetadata {
  frontmatter?: Record<string, unknown>;
  frontmatterPosition?: Pos;
  links?: LinkCache[];
  tags?: TagCache[];
  headings?: HeadingCache[];
  embeds?: EmbedCache[];
  /** @since 1.6.6 */
  footnotes?: FootnoteCache[];
  /** @since 1.8.7 */
  footnoteRefs?: FootnoteRefCache[];
  /** @since 1.8.7 */
  referenceLinks?: ReferenceLinkCache[];
  sections?: SectionCache[];
  listItems?: ListItemCache[];
  /** @since 1.4.0 */
  frontmatterLinks?: FrontmatterLinkCache[];
  blocks?: Record<string, BlockCache>;
}

/**
 * FootnoteCache — A footnote definition in the document.
 * @since 1.6.6
 */
export interface FootnoteCache {
  id: string;
  position: Pos;
}

/**
 * FootnoteRefCache — A footnote reference in the document.
 * @since 1.8.7
 */
export interface FootnoteRefCache {
  id: string;
  position: Pos;
}

/**
 * ReferenceLinkCache — A reference-style link definition in the document.
 * @since 1.8.7
 */
export interface ReferenceLinkCache {
  id: string;
  link: string;
  position: Pos;
}

/**
 * FrontmatterLinkCache — A link found inside frontmatter.
 * @since 1.4.0
 */
export interface FrontmatterLinkCache {
  key: string;
  link: string;
  original: string;
  displayText?: string;
}

/**
 * IMetadataCacheShim — Obsidian-compatible MetadataCache interface subset.
 */
export interface IMetadataCacheShim {
  getFileCache(file: TFile): CachedMetadata | null;
  getCache(path: string): CachedMetadata | null;
  getFirstLinkpathDest(linkpath: string, sourcePath: string): TFile | null;
  resolvedLinks: Record<string, Record<string, number>>;
  unresolvedLinks: Record<string, Record<string, number>>;
  /** All links in the vault that point at `file`, grouped by source path. */
  getBacklinksForFile(file: TFile): { data: Map<string, LinkCache[]>; count(): number };
  /** Whether `path` matches the user's "Excluded files" filters. */
  isUserIgnored(path: string): boolean;
  on(event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef;
  off(event: string, callback: (...args: unknown[]) => void): void;
  trigger(event: string, ...args: unknown[]): void;
}

// ─── Plugin Security and Permissions ───────────────────────────────────────────

/**
 * PluginPermissions — Configurable permissions for a plugin.
 * Deny-by-default: new plugins start with all permissions disabled.
 */
export interface PluginPermissions {
  network: boolean;
  networkAllowlist: string[];
  filesystemWrite: boolean;
  domManipulation: boolean;
}

/**
 * PluginStatus — Activation state of a plugin.
 */
export type PluginStatus = 'active' | 'inactive' | 'error' | 'loading';

/**
 * PluginRegistryEntry — Persistent registry entry for an installed plugin.
 */
export interface PluginRegistryEntry {
  pluginId: string;
  manifest: PluginManifestData;
  status: PluginStatus;
  permissions: PluginPermissions;
  compatibilityLevel: 'full' | 'partial' | 'unsupported' | 'unknown';
  error?: string;
}

/**
 * TrackedResources — Resources tracked by the sandbox for cleanup on deactivation.
 */
export interface TrackedResources {
  timers: Set<number>;
  domElements: Set<Element>;
  eventListeners: Array<{ target: EventTarget; event: string; listener: EventListenerOrEventListenerObject }>;
  websockets: Set<WebSocket>;
}

/**
 * SandboxContext — Sandboxed execution context for a plugin.
 */
export interface SandboxContext {
  pluginId: string;
  vaultId: string;
  storagePrefix: string;
  permissions: PluginPermissions;
  trackedResources: TrackedResources;
}

/**
 * IPluginSandbox — Plugin sandbox interface for isolation and resource management.
 */
export interface IPluginSandbox {
  /** Create a sandboxed execution context for a plugin */
  createContext(pluginId: string, permissions: PluginPermissions): SandboxContext;
  /** Monitor main-thread blocking */
  startMonitoring(pluginId: string): void;
  /** Stop monitoring */
  stopMonitoring(pluginId: string): void;
  /** Cleanup all resources for a plugin */
  cleanup(pluginId: string): void;
}

// ─── Plugin Instance and App Shim types ────────────────────────────────────────

/**
 * PluginInstance — Runtime representation of a loaded Obsidian plugin.
 * Provides lifecycle hooks and API access methods.
 */
export interface PluginInstance {
  manifest: PluginManifestData;
  app: IAppShim;
  onload(): Promise<void> | void;
  /**
   * Marks the Component base as loaded before `onload()` runs, so `addChild` loads children added during and after it.
   * Present on instances of Slatebase's `Plugin`; bundles that bring their own base class may not have it.
   */
  __markLoadedByHost?(): void;
  onunload(): void;
  loadData(): Promise<unknown>;
  saveData(data: unknown): Promise<void>;
  addCommand(command: { id: string; name: string; callback: () => void; hotkeys?: Hotkey[] }): Command;
  addSettingTab(tab: unknown): void;
  addRibbonIcon(icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement;
  registerEvent(eventRef: EventRef): void;
  registerView(viewType: string, creator: unknown): void;
  /**
   * Obsidian API since 1.7.2. Called once, right after the user manually
   * enables the plugin (not on the auto-load of an already-active plugin at
   * startup) — a place for one-time setup like registering a custom view type.
   */
  onUserEnable?(): void;
  /**
   * Obsidian API since 1.5.7. Called when the plugin's settings (data.json)
   * change from outside the running instance — e.g. synced in from another
   * device — so the plugin can reload them instead of overwriting the
   * external change on its next save.
   */
  onExternalSettingsChange?(): Promise<void> | void;
}

/**
 * PluginManifestData — Minimal manifest data carried by plugin instances.
 */
export interface PluginManifestData {
  id: string;
  name: string;
  version: string;
  minAppVersion?: string;
  author?: string;
  description?: string;
  [key: string]: unknown;
}

/**
 * Hotkey — Keyboard shortcut definition for a command.
 */
export interface Hotkey {
  modifiers: string[];
  key: string;
}

/**
 * IFileManagerShim — Obsidian FileManager interface subset.
 */
export interface IFileManagerShim {
  /** Rename/move a file to a new path. Updates vault references. */
  renameFile(file: TFile, newPath: string): Promise<void>;
  getAvailablePathForAttachment(filename: string, sourcePath?: string): Promise<string>;
  /** Read and optionally modify the frontmatter of a markdown file. */
  processFrontMatter(file: TFile, fn: (frontmatter: Record<string, unknown>) => void): Promise<void>;
  /** Generate a markdown link string to a file. */
  generateMarkdownLink(file: TFile, sourcePath: string, subpath?: string, alias?: string): string;
  /** Get the default parent folder for new files. */
  getNewFileParent(sourcePath: string): TFolder;
  /** Create a new markdown file with the given name in the given folder. */
  createNewMarkdownFile(folder: TFolder, name: string): Promise<TFile>;
  /** Prompt user for deletion and delete the file (moves to trash). Resolves to whether it was deleted. */
  promptForFileDeletion(file: TFile): Promise<boolean>;
}

/**
 * IAppShim — Obsidian App API emulation interface.
 * Central entry point for plugins to access vault, workspace, metadata cache, and file manager.
 */
export interface IAppShim {
  vault: IVaultShim;
  workspace: IWorkspaceShim;
  metadataCache: IMetadataCacheShim;
  fileManager: IFileManagerShim;
  plugins: {
    plugins: Record<string, PluginInstance>;
    enabledPlugins: Set<string>;
    manifests: Record<string, PluginManifestData>;
    getPlugin(id: string): PluginInstance | undefined;
    /** Re-fetch manifest data for installed plugins from the backend. */
    loadManifests(): Promise<void>;
    /** Wait until any in-flight plugin registry writes have been persisted. */
    requestSaveConfig(): Promise<void>;
    /**
     * Enable (loading it first if needed) and persist the plugin's enabled
     * state. Mirrors the Settings page toggle exactly, including that it may
     * reload the page after a successful disable (see disablePluginAndSave).
     */
    enablePluginAndSave(pluginId: string): Promise<void>;
    /**
     * Disable and persist the plugin's disabled state. Reloads the page once
     * the disable completes, but only if the disabled id is in
     * PLUGINS_REQUIRING_RELOAD_ON_DISABLE (plugin-context.ts) — currently just
     * LiveSync, which cannot reinitialize within the same session after being
     * unloaded. Every other plugin is cleaned up in-session, no reload.
     * Calling this on ANY plugin id — including one the caller does not own —
     * reloads the whole app for everyone if that id is in the set; there is
     * no per-caller scoping.
     */
    disablePluginAndSave(pluginId: string): Promise<void>;
  };
  setting: {
    open(): void;
    close(): void;
    openTabById(id: string): boolean;
  };
}
