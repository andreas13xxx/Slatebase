import { deferUntilOnloadReturns } from '../layout-ready-queue';
import { getLinkSuggestManager } from '../link-suggest-manager'
import { EventSystem, tryTriggerRef } from '../event-system';
import { debugOnce, warnOnce } from '../log';
import { goToLine } from '../../../hooks/useCursorPosition';
import { resolveWikilinkTarget } from '../../link-resolver';
import type { DirectoryTree } from '../../../types';
import type { EventRef, IWorkspaceShim, TAbstractFile, TFile, Side } from '../types';
import { registerMainWindowContainer, ViewRegistry, WorkspaceItem, WorkspaceLeaf, WorkspaceParent, WorkspaceRibbon, WorkspaceRoot, WorkspaceSidedock, WorkspaceFloating, WorkspaceTabs } from '../view-registry';
import { buildLayoutJson, mirrorPaneTree, paneLayoutSignature, VIEW_TAB_PREFIX } from '../pane-layout';
import type { TabEntry } from '../../../state/tabState';
import { EditorShim } from '../editor-shim';
import type { IEditor } from '../editor-shim';
import { refreshPluginExtensions, getActiveEditorContainerEl, setEditorContainerMountedListener } from '../../../editor/plugin-extensions';
import { recordGapRead, recordGapCall, isObjectPrototypeMember } from '../api-gap-registry';
import { createFileItemsProxy, getFileExplorerItemsMap, getSelectedFileExplorerItems, createFileForElementMap, getFileExplorerContentEl, type FileExplorerFileItem } from '../file-explorer-dom-registry';
import { getToolbarPrefs, setToolbarVisible, toggleToolbarVisible, type ToolbarPosition } from '../../../state/toolbarStore';
import {
  registerHoverLinkSource,
  unregisterHoverLinkSource,
  requestHoverPreview,
  hoverLinkEventToRequest,
  getHoverLinkSources,
} from '../hover-link-bus';
import { requestPaneSplit } from '../pane-split-bridge';
import { translateNow } from '../../../i18n';
import { protocolHandlerMap, registerProtocolHandler, unregisterProtocolHandler, type ProtocolHandler } from '../protocol-handlers';
import { getCurrentPluginId } from '../plugin-execution-context';
import { getFoldVault } from '../../../editor/foldPersistence';
import { getActiveVaultShimRef } from './vault-shim';
import { getRecent as getRecentFiles } from '../../../state/recentFilesStore';
import { flush as flushWorkspaceState } from '../../../state/workspaceStore';
import { EXPLORER_SORT_ORDERS, isExplorerSortOrder, sortExplorerEntries, type ExplorerSortOrder } from '@slatebase/shared-contracts';
import { getExplorerSortOrder, resortExplorer, setExplorerSortHooks, setExplorerSortOrder } from '../../../state/explorerSortStore';
import { Menu } from '../menu';
import { buildTFileFromPath, buildTFolderFromPath } from '../plugin-event-bridge';
import type { PaneTree, SplitDirection } from '../../../state/paneTreeState';

/**
 * Map an Obsidian split direction (which names the DIVIDER) to our
 * `SplitDirection` (which names the LAYOUT). Obsidian `'vertical'` = a vertical
 * divider = panes side by side = our `'horizontal'`; Obsidian `'horizontal'` =
 * stacked = our `'vertical'`.
 */
function obsidianToPaneDirection(direction: 'horizontal' | 'vertical'): SplitDirection {
  return direction === 'vertical' ? 'horizontal' : 'vertical';
}

/**
 * Builds a `leftRibbon`/`rightRibbon` handle bound to Slatebase's toolbar.
 *
 * The handle only acts while the toolbar is docked to `side`; on the other
 * side there is no bar, so it reports `collapsed: true` and its calls do
 * nothing. `collapsed` is a getter, not a stored flag, so it always reflects
 * the live store rather than whatever it was at construction time.
 */
function createRibbonHandle(side: ToolbarPosition) {
  const ownsToolbar = () => getToolbarPrefs().position === side;
  const handle = Object.assign(new WorkspaceRibbon(), {
    side: side as string,
    hide: () => { if (ownsToolbar()) setToolbarVisible(false); },
    show: () => { if (ownsToolbar()) setToolbarVisible(true); },
    toggle: () => { if (ownsToolbar()) toggleToolbarVisible(); },
  });
  Object.defineProperty(handle, 'collapsed', {
    get: () => !(ownsToolbar() && getToolbarPrefs().visible),
    enumerable: true,
    configurable: true,
  });
  return handle as typeof handle & { collapsed: boolean };
}

/**
 * WorkspaceShim — Obsidian Workspace API emulation.
 *
 * Provides:
 * - `getActiveFile()`: returns the currently active TFile or null
 * - Event system: `on`, `off`, `trigger` for workspace events (file-open, active-leaf-change)
 * - `setActiveFile(file)`: external method to update the active file state
 * - `registerView(type, creator)`: register a custom view type (Calendar, Kanban, etc.)
 * - `getLeaf()` / `getRightLeaf()` / `revealLeaf()`: leaf management for plugin views
 * - `getLeavesOfType()` / `detachLeavesOfType()`: view instance queries
 * - `getActiveLeaf()` / `setActiveLeaf()` / `getUnpinnedLeaf()`: active leaf tracking
 * - `createLeafBySplit()` / `splitActiveLeaf()`: split emulation (creates new tab)
 * - ES6 Proxy for non-emulated property/method access (returns no-op with console.warn, once per property)
 *
 * @example
 * ```ts
 * const workspace = new WorkspaceShim();
 * workspace.on('file-open', (file) => console.log('Opened:', file));
 * workspace.setActiveFile(myTFile);
 * ```
 */
/**
 * Shape of the synthetic `view` object attached to the shared fileLeaf, used
 * both for regular file tabs (setActiveFile) and the "empty" fallback
 * (getOrCreateEmptyLeaf). Covers the View surface real plugins call on
 * whatever leaf happens to be active, without necessarily checking it first.
 */
/**
 * Builds a placeholder container carrying the `.markdown-source-view` marker
 * that plugins query for an editor insertion point (e.g. "Editing Toolbar"
 * builds its floating selection toolbar off
 * `containerEl.querySelector('.markdown-source-view')`), for use before the
 * real CM6 editor has mounted.
 *
 * Real Obsidian's leaf DOM skeleton — including that marker — exists
 * synchronously, before the CM6 instance inside it finishes initializing.
 * Without this, `querySelector('.markdown-source-view')` returns null during
 * a plugin's synchronous onload()/onLayoutReady() init. Plugins treat that as
 * "nothing to attach to yet" and skip their own setup, but never get a signal
 * to retry once the real editor mounts — leaving a field like a cached
 * toolbar element permanently unset and throwing the next time selection
 * handling reads it.
 */
function createMarkdownSourceViewPlaceholder(): HTMLElement {
  const container = document.createElement('div');
  container.className = 'plugin-view-container';
  const marker = document.createElement('div');
  marker.className = 'markdown-source-view mod-cm6';
  container.appendChild(marker);
  return container;
}

/**
 * Shape of the synthetic `view` object attached to the file-explorer leaf
 * (`getLeavesOfType('file-explorer')[0].view`). Real: `fileItems` and `containerEl`; the sort
 * order (`sortOrder`, `setSortOrder()`, `sort()`, `requestSort()`, backed by
 * `state/explorerSortStore.ts`); and the sort interface plugins patch (`getSortedFolderItems()`,
 * `onHeaderMenu()`, `tree.infinityScroll`), see `createFileExplorerView()`. Everything else a
 * plugin might reach for (`createFolderDom`, …) falls through the Proxy in
 * `wrapFileExplorerView()` to the standard no-op-with-warning gap mechanism, same as
 * `WorkspaceLeaf.wrapWithProxy`.
 */
/** What `getSortedFolderItems()` is given: a `TFolder` (only its path and children are read). */
interface FileExplorerFolderLike {
  path?: string;
  children?: ReadonlyArray<{ path: string; name?: string; children?: unknown; stat?: { mtime?: number; ctime?: number } }>;
}

/** One row of a folder in explorer order. A mounted row is the live `fileItems` entry, any other only names its file. */
type FileExplorerSortItem = FileExplorerFileItem | { file: TAbstractFile };

interface FileExplorerLeafView {
  getViewType: () => string;
  getDisplayText: () => string;
  getIcon: () => string;
  getState: () => Record<string, unknown>;
  setState: () => Promise<void>;
  getEphemeralState: () => Record<string, unknown>;
  setEphemeralState: () => void;
  readonly containerEl: HTMLElement;
  readonly fileItems: Record<string, FileExplorerFileItem | undefined>;
  readonly files: Pick<WeakMap<HTMLElement, TAbstractFile>, 'get' | 'has'>;
  readonly navFileContainerEl: HTMLElement | undefined;
  /** Set by plugins that run their own drag and drop; nothing in Slatebase reads it. */
  lastDropTargetEl: HTMLElement | null;
  readonly sortOrder: string;
  setSortOrder: (order: string) => void;
  getSortedFolderItems: (folder: FileExplorerFolderLike) => FileExplorerSortItem[];
  onHeaderMenu: (menu: Menu) => void;
  readonly tree: { selectedDoms: Set<FileExplorerFileItem>; infinityScroll: { compute: () => void; invalidateAll: () => void } };
  onOpen: () => Promise<void>;
  onClose: () => Promise<void>;
  sort: () => void;
  requestSort: () => void;
}

let fileExplorerContainerElFallback: HTMLElement | null = null;

/**
 * `containerEl` for the file-explorer view is deliberately a static,
 * permanently detached placeholder — never the real, live
 * `.file-explorer-tree` DOM node. That node is shared, persistent UI (never
 * remounted per vault); handing it out as a leaf's `containerEl` would put
 * it one `view.containerEl.remove()` away (e.g. `ViewRegistry.clear()`, or a
 * plugin calling `leaf.detach()`) from being permanently ripped out of the
 * page. The actual DOM access this feature exists for goes through
 * `fileItems[path].titleEl`/`.selfEl` instead, which is what real plugins
 * (Iconize) use.
 */
function getFileExplorerContainerEl(): HTMLElement {
  return fileExplorerContainerElFallback ??= document.createElement('div');
}

const fileExplorerEmulatedProperties = new Set<string | symbol>([
  'getViewType', 'getDisplayText', 'getIcon', 'getState', 'setState',
  'getEphemeralState', 'setEphemeralState', 'containerEl', 'fileItems',
  'files', 'navFileContainerEl', 'lastDropTargetEl',
  'sortOrder', 'setSortOrder', 'sort', 'requestSort', 'onOpen', 'onClose',
  'getSortedFolderItems', 'onHeaderMenu', 'tree',
]);

function wrapFileExplorerView(view: FileExplorerLeafView): FileExplorerLeafView {
  return new Proxy(view, {
    get(target: FileExplorerLeafView, prop: string | symbol): unknown {
      if (fileExplorerEmulatedProperties.has(prop)) {
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      }
      if (typeof prop === 'symbol') return Reflect.get(target, prop, target);
      if (prop === 'then') return undefined;
      if (isObjectPrototypeMember(prop)) {
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value;
      }
      // A leading underscore marks a field a plugin keeps on the view itself (Word-Smith's
      // `_wsSortPatched`, `_wsMenuPatched`), never Obsidian API. Unset it reads `undefined`; set,
      // it reads what the plugin stored. Only a name Obsidian could define is a gap.
      if (prop.startsWith('_')) return Reflect.get(target, prop, target);

      if (recordGapRead('FileExplorerView', prop)) {
        console.warn(
          `[FileExplorerView] Access to non-emulated file-explorer view property "${prop}". ` +
          `Slatebase only emulates fileItems/containerEl, the sort order and the sort interface on this view — everything else is a ` +
          `no-op. Inspect all gaps with window.__slatebasePluginApiGaps().`
        );
      }
      return (...args: unknown[]) => {
        recordGapCall('FileExplorerView', prop);
        void args;
        return undefined;
      };
    },
  }) as FileExplorerLeafView;
}

/**
 * `setState` on the built-in synthetic views. Slatebase's tabs own the real
 * state (open file, mode), so restoring a view state through this handle
 * changes nothing - reported rather than silently accepted.
 */
async function syntheticViewSetState(): Promise<void> {
  warnOnce(
    'WorkspaceLeaf.view.setState',
    '[WorkspaceShim] view.setState() on a built-in view has no effect: the open file and mode are owned by the tab, not the view.',
  );
}

/**
 * `setEphemeralState` on the built-in synthetic views. A `line` (0-indexed, as
 * in Obsidian) moves the cursor of the live editor, which is what plugins use
 * it for; scroll, cursor ranges and highlights are not applied.
 */
function syntheticViewSetEphemeralState(state?: unknown): void {
  const line = (state as { line?: unknown } | null | undefined)?.line;
  if (typeof line === 'number' && Number.isFinite(line)) {
    goToLine(line + 1);
    return;
  }
  if (state && typeof state === 'object' && Object.keys(state).length > 0) {
    debugOnce(
      'WorkspaceLeaf.view.setEphemeralState',
      '[WorkspaceShim] view.setEphemeralState() only applies `line`; scroll, cursor, focus and highlight are ignored.',
    );
  }
}

/** `view.setSortOrder()`: stores the order in the vault's workspace.json; an order Slatebase does not know is refused loudly. */
function setFileExplorerSortOrder(order: string): void {
  if (!isExplorerSortOrder(order)) {
    warnOnce(
      'FileExplorerView.setSortOrder',
      `[FileExplorerView] setSortOrder("${String(order)}") is not one of Slatebase's sort orders (alphabetical, alphabeticalReverse, byModifiedTime, byModifiedTimeReverse, byCreatedTime, byCreatedTimeReverse) and was ignored.`,
    );
    return;
  }
  setExplorerSortOrder(order).catch((error: unknown) => {
    warnOnce('FileExplorerView.setSortOrder.failed', '[FileExplorerView] setSortOrder() could not be stored in the vault.', error);
  });
}

/** `onOpen`/`onClose` on the explorer: the app owns its lifecycle, so a plugin calling them changes nothing. */
async function syntheticExplorerLifecycle(name: 'onOpen' | 'onClose'): Promise<void> {
  debugOnce(
    `FileExplorerView.${name}`,
    `[FileExplorerView] ${name}() has no effect: the file explorer is owned by Slatebase, not by the view.`,
  );
}

/** The folder whose children the explorer is sorting right now (set around the plugin hook, see `sortWithPlugin`). */
let renderingFolder: { path: string; entries: DirectoryTree[] } | null = null;

/** Obsidian names the vault root `/`; Slatebase's tree uses the empty path. */
function folderKey(folder: FileExplorerFolderLike | null | undefined): string {
  const path = folder?.path ?? '';
  return path === '/' ? '' : path;
}

function toExplorerSortItem(entry: Pick<DirectoryTree, 'path' | 'name' | 'type'>): FileExplorerSortItem {
  const mounted = getFileExplorerItemsMap().get(entry.path);
  if (mounted) return mounted;
  return { file: entry.type === 'directory' ? buildTFolderFromPath(entry.path, entry.name) : buildTFileFromPath(entry.path) };
}

/**
 * `view.getSortedFolderItems(folder)`: the rows of one folder in the order the explorer shows them.
 * This is what plugins with their own order (Word-Smith, Flexplorer) wrap: they call the original,
 * reorder the result by `item.file.path` and return it. While the explorer renders that folder the
 * answer is exactly what it is about to draw; asked at any other time it sorts the folder's
 * children with the current sort order.
 */
function builtinGetSortedFolderItems(folder: FileExplorerFolderLike): FileExplorerSortItem[] {
  const path = folderKey(folder);
  if (renderingFolder !== null && renderingFolder.path === path) {
    return renderingFolder.entries.map(toExplorerSortItem);
  }
  const children = folder?.children ?? [];
  const entries: DirectoryTree[] = children.map((child) => ({
    name: child.name ?? child.path.split('/').pop() ?? child.path,
    path: child.path,
    type: child.children !== undefined ? 'directory' : 'file',
    mtime: child.stat?.mtime,
    ctime: child.stat?.ctime,
  }));
  return sortExplorerEntries(entries, getExplorerSortOrder()).map(toExplorerSortItem);
}

/**
 * Lets a plugin that replaced `view.getSortedFolderItems` decide the order of one folder. Called
 * by the explorer for every folder it draws; without a replacement it returns `sorted` untouched.
 * Rows the plugin leaves out stay (after the ones it names, in the built-in order): Slatebase
 * never hides a file because a plugin forgot it.
 */
function sortWithPlugin(raw: FileExplorerLeafView, folderPath: string, sorted: DirectoryTree[]): DirectoryTree[] {
  if (raw.getSortedFolderItems === builtinGetSortedFolderItems) return sorted;

  const folder = getActiveVaultShimRef()?.getAbstractFileByPath(folderPath === '' ? '/' : folderPath) ?? buildTFolderFromPath(folderPath);
  renderingFolder = { path: folderPath, entries: sorted };
  let result: unknown;
  try {
    result = raw.getSortedFolderItems(folder as FileExplorerFolderLike);
  } catch (error) {
    warnOnce('FileExplorerView.getSortedFolderItems.threw', '[FileExplorerView] A plugin\'s getSortedFolderItems() threw; the built-in order is shown.', error);
    return sorted;
  } finally {
    renderingFolder = null;
  }
  if (!Array.isArray(result)) {
    warnOnce('FileExplorerView.getSortedFolderItems.shape', '[FileExplorerView] A plugin\'s getSortedFolderItems() did not return an array; the built-in order is shown.');
    return sorted;
  }

  const byPath = new Map(sorted.map((entry) => [entry.path, entry]));
  const ordered: DirectoryTree[] = [];
  for (const item of result as Array<{ file?: { path?: unknown } } | null>) {
    const path = item?.file?.path;
    const entry = typeof path === 'string' ? byPath.get(path) : undefined;
    if (entry !== undefined) {
      ordered.push(entry);
      byPath.delete(path as string);
    }
  }
  return [...ordered, ...byPath.values()];
}

/**
 * `view.onHeaderMenu(menu)`: fills the menu of the explorer's sort button. Obsidian puts its sort
 * orders there and plugins wrap the function to append their own entries (Word-Smith's "Custom
 * order"), so the built-in fills in one entry per order, checked for the current one.
 */
function builtinOnHeaderMenu(this: FileExplorerLeafView, menu: Menu): void {
  const current = getExplorerSortOrder();
  const labels: Record<ExplorerSortOrder, string> = {
    alphabetical: translateNow('commonUi.c_es_alphabetical'),
    alphabeticalReverse: translateNow('commonUi.c_es_alphabeticalReverse'),
    byModifiedTime: translateNow('commonUi.c_es_byModifiedTime'),
    byModifiedTimeReverse: translateNow('commonUi.c_es_byModifiedTimeReverse'),
    byCreatedTime: translateNow('commonUi.c_es_byCreatedTime'),
    byCreatedTimeReverse: translateNow('commonUi.c_es_byCreatedTimeReverse'),
  };
  for (const order of EXPLORER_SORT_ORDERS) {
    menu.addItem((item) => item
      .setTitle(labels[order])
      .setChecked(order === current)
      // Through the view, so a plugin that wrapped setSortOrder (Word-Smith switches its own order off) sees the choice.
      .onClick(() => { this.setSortOrder(order); }));
  }
}

/** The raw (not Proxy-wrapped) explorer view, for the hooks the explorer UI calls. */
let explorerViewRaw: FileExplorerLeafView | null = null;

/**
 * Fills `menu` with what the explorer's sort button would show, when a plugin replaced
 * `view.onHeaderMenu`. Returns false when it did not (or no plugin has looked at the explorer yet):
 * the UI then uses its own entries, which are the same orders.
 */
export function fillFileExplorerHeaderMenu(menu: Menu): boolean {
  const raw = explorerViewRaw;
  if (raw === null || raw.onHeaderMenu === builtinOnHeaderMenu) return false;
  try {
    raw.onHeaderMenu(menu);
  } catch (error) {
    console.error('[FileExplorerView] A plugin\'s onHeaderMenu() threw; the built-in sort menu is shown.', error);
    return false;
  }
  return true;
}

/** Builds the (Proxy-wrapped) synthetic file-explorer view. */
function createFileExplorerView(): FileExplorerLeafView {
  // Obsidian's view is an instance of a class and plugins patch the class's prototype
  // (`Object.getPrototypeOf(view).getSortedFolderItems = …`, Flexplorer). So the methods live on a
  // prototype of their own; with a plain object the patch would land on Object.prototype and show up
  // as a property of every object in the page (React then reads it as a prop of each DOM element).
  const prototype = {
    getViewType: () => 'file-explorer',
    getDisplayText: () => 'Files',
    getIcon: () => 'folder',
    getState: () => ({ sortOrder: getExplorerSortOrder() }),
    setState: syntheticViewSetState,
    getEphemeralState: () => ({}),
    setEphemeralState: syntheticViewSetEphemeralState,
    setSortOrder: setFileExplorerSortOrder,
    // The explorer sorts while it renders, so asking for a sort just renders it again.
    sort: resortExplorer,
    requestSort: resortExplorer,
    getSortedFolderItems: builtinGetSortedFolderItems,
    onHeaderMenu: builtinOnHeaderMenu,
    onOpen: () => syntheticExplorerLifecycle('onOpen'),
    onClose: () => syntheticExplorerLifecycle('onClose'),
  };
  const raw = Object.create(prototype, Object.getOwnPropertyDescriptors({
    get containerEl() { return getFileExplorerContainerEl(); },
    get fileItems() { return createFileItemsProxy(); },
    get files() { return createFileForElementMap(); },
    get navFileContainerEl() { return getFileExplorerContentEl(); },
    lastDropTargetEl: null,
    get sortOrder() { return getExplorerSortOrder(); },
    // Obsidian lays its rows out with a virtual scroller and plugins poke it after changing the
    // order. Slatebase's rows are plain DOM the browser lays out, so there is no layout to
    // invalidate (`invalidateAll`); `compute` is how a plugin asks for a re-sort.
    tree: {
      get selectedDoms() { return getSelectedFileExplorerItems(); },
      infinityScroll: { compute: resortExplorer, invalidateAll: () => undefined },
    },
  })) as FileExplorerLeafView;
  explorerViewRaw = raw;
  setExplorerSortHooks({
    sortChildren: (folderPath, sorted) => sortWithPlugin(raw, folderPath, sorted),
    chooseOrder: (order) => {
      if (raw.setSortOrder === setFileExplorerSortOrder) return false;
      raw.setSortOrder(order);
      return true;
    },
  });
  return wrapFileExplorerView(raw);
}

interface SyntheticFileLeafView {
  view: {
    /** Back-reference to the owning leaf (real `View.leaf`; Homepage reads `view.leaf.history`). */
    leaf: unknown;
    file: TFile | null;
    getViewType: () => string;
    getMode: () => string;
    getDisplayText: () => string;
    getIcon: () => string;
    getState: () => Record<string, unknown>;
    setState: () => Promise<void>;
    getEphemeralState: () => Record<string, unknown>;
    setEphemeralState: () => void;
    readonly containerEl: HTMLElement;
    onClose: () => Promise<void>;
    onunload: () => void;
  };
}

/** Duck-typed shape of the built-in "empty state" view `getLeaf()` stubs onto an unassigned leaf. */
interface EmptyLeafView {
  view: {
    leaf: unknown;
    file: null;
    getViewType: () => string;
    getDisplayText: () => string;
    getIcon: () => string;
    getState: () => Record<string, unknown>;
    setState: () => Promise<void>;
    getEphemeralState: () => Record<string, unknown>;
    setEphemeralState: () => void;
    readonly containerEl: HTMLElement;
    onClose: () => Promise<void>;
    onunload: () => void;
  };
}

/**
 * A leaf is "reusable" by `getLeaf()`'s falsy-newLeaf branch if it either never got a
 * view assigned, or still carries the synthetic empty-state view this same function
 * stubs on below — real Obsidian's `getLeaf(false)` reuses an idle "New tab" leaf rather
 * than piling up empty tabs, and that's exactly what an empty-view leaf here represents.
 */
/**
 * Whether the editor behind an `activeEditor` claim has been taken out of the document. A claim does not have
 * to expose an element; without one it is never judged stale (the plugin is then trusted to clear it).
 */
function isDetachedEditorClaim(claim: { editor: IEditor; file: TFile | null }): boolean {
  const c = claim as unknown as {
    containerEl?: unknown
    editorEl?: unknown
    editor?: { containerEl?: unknown; cm?: { dom?: unknown } }
  }
  const element = [c.containerEl, c.editorEl, c.editor?.containerEl, c.editor?.cm?.dom].find((candidate) => candidate instanceof HTMLElement)
  return element instanceof HTMLElement && !element.isConnected
}

function isReusableEmptyLeaf(leaf: WorkspaceLeaf): boolean {
  return leaf.view === null || leaf.view.getViewType() === 'empty';
}

const RECENT_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'webp', 'avif']);

export class WorkspaceShim implements IWorkspaceShim {
  private events: EventSystem;
  private activeFile: TFile | null = null;
  activeLeaf: WorkspaceLeaf | null = null;
  private fileLeaf: WorkspaceLeaf | null = null;
  /**
   * The most recently active leaf in the MAIN area specifically — distinct from
   * `activeLeaf`, which also tracks sidebar leaves (e.g. a plugin's own toolbar
   * panel in the Context Panel). Real Obsidian's `getMostRecentLeaf()` defaults
   * to `root = this.rootSplit`, deliberately excluding sidebar leaves, so that
   * a sidebar panel (Advanced Tables' table-controls toolbar, for one) can look
   * up "the editor I should act on" even while the user's focus/click is inside
   * the sidebar itself. Sharing a single field with `activeLeaf` broke exactly
   * that: revealing the sidebar leaf overwrote it, and the toolbar's own
   * `instanceof MarkdownView` check against the wrong leaf failed.
   */
  private mostRecentMainLeaf: WorkspaceLeaf | null = null;
  /**
   * Singleton synthetic leaf backing `workspace.getLeavesOfType('file-explorer')`
   * — see `getOrCreateFileExplorerLeaf()` for why it's built directly with
   * `new WorkspaceLeaf(...)` instead of `viewRegistry.createLeaf()`.
   */
  private fileExplorerLeaf: WorkspaceLeaf | null = null;
  private viewRegistry: ViewRegistry | null = null;
  /** Fallback for leaf requests before `setViewRegistry()` — see `leafRegistry()`. */
  private detachedRegistry: ViewRegistry | null = null;
  private app: unknown = null;
  private directoryTree: DirectoryTree | null = null;
  private onOpenFile: ((filePath: string) => void) | null = null;
  // EditorShim.create() rather than `new`: it wraps the instance in the
  // non-emulated-access safety net, so an unemulated `editor.*` is a logged,
  // enumerable gap instead of a bare TypeError inside plugin code.
  private editorShim: EditorShim = EditorShim.create();

  /**
   * The currently active editor, or null if no markdown file is being edited.
   * Plugins access this via `app.workspace.activeEditor?.editor`.
   */
  get activeEditor(): { editor: IEditor; file: TFile | null; contentEl?: HTMLElement; containerEl?: HTMLElement } | null {
    const claim = this.activeEditorOverride;
    if (claim) {
      // A modal that is closed without a blur never clears its claim. Its editor's DOM is gone with it, so a
      // claim whose element is no longer in the document is stale and must not shadow the real active editor.
      if (!isDetachedEditorClaim(claim)) return claim;
      this.activeEditorOverride = null;
    }
    if (!this.activeFile) return null;
    // Obsidian's active editor is the MarkdownFileInfo (the view): plugins also read its `contentEl`
    // and `containerEl` (make-md queries `.cm-sizer` inside `contentEl`). Both are the live editor
    // container, a detached placeholder only while no editor is mounted.
    const liveEl = (): HTMLElement =>
      getActiveEditorContainerEl() ?? (this.activeEditorElFallback ??= createMarkdownSourceViewPlaceholder());
    return {
      editor: this.editorShim,
      file: this.activeFile,
      get contentEl() { return liveEl(); },
      get containerEl() { return liveEl(); },
    };
  }

  private activeEditorElFallback: HTMLElement | null = null;

  /**
   * Obsidian lets an embedded editor claim the active-editor slot (`workspace.activeEditor = owner` on focus,
   * `null` on blur) -- TaskNotes' modal editors do. Without a setter the assignment threw "setting getter-only
   * property". The claim wins until it is cleared, then the derived editor of the active file applies again.
   */
  set activeEditor(owner: { editor: IEditor; file: TFile | null } | null) {
    this.activeEditorOverride = owner;
  }

  private activeEditorOverride: { editor: IEditor; file: TFile | null } | null = null;

  /**
   * Whether the workspace layout is ready. In Slatebase, plugins load after
   * FCP, so the layout is always considered ready when plugins execute.
   */
  readonly layoutReady: boolean = true;

  constructor() {
    this.events = new EventSystem();
    // Re-fire the leaf/layout events once the CM6 editor actually mounts. Plugins
    // that build DOM-dependent UI off `activeLeaf.view.containerEl` (e.g. "Editing
    // Toolbar") run their first attempt during onload/onLayoutReady, before the
    // editor has mounted, so that attempt finds an empty containerEl and gives up
    // silently. Without this, they never get a second chance since our shim only
    // fires these events on an actual file/leaf change, which may not happen again.
    setEditorContainerMountedListener(() => {
      this.events.trigger('layout-change');
      if (this.activeLeaf) this.events.trigger('active-leaf-change', this.activeLeaf);
    });
  }

  /**
   * Attach a ViewRegistry instance for view management.
   * Called by the PluginProvider after constructing both the WorkspaceShim and ViewRegistry.
   */
  setViewRegistry(registry: ViewRegistry, app: unknown): void {
    this.viewRegistry = registry;
    this.app = app;
  }

  /**
   * The attached ViewRegistry, or — if a plugin asks for a leaf before the
   * PluginProvider attached one — a private detached registry, so the leaf
   * factories below return a usable (if never rendered) leaf instead of
   * throwing on `null.createLeaf()`.
   */
  private leafRegistry(): ViewRegistry {
    if (this.viewRegistry) return this.viewRegistry;
    warnOnce(
      'WorkspaceShim.leafRegistry.notAttached',
      '[WorkspaceShim] leaf requested before ViewRegistry attached — returning a detached leaf.',
    );
    this.detachedRegistry ??= new ViewRegistry();
    return this.detachedRegistry;
  }

  /**
   * Returns the currently active TFile when a file tab is active.
   * Returns null when no file tab is active (settings tab, graph view, no tab).
   */
  getActiveFile(): TFile | null {
    return this.activeFile;
  }

  /**
   * Register a callback for the given workspace event.
   * Supported events: 'file-open', 'active-leaf-change'
   */
  on(event: string, callback: (...args: unknown[]) => void, context?: unknown): EventRef {
    return this.events.on(event, callback, context);
  }

  /**
   * Remove a callback for the given workspace event.
   * Multiple calls with the same callback don't throw.
   */
  off(event: string, callback: (...args: unknown[]) => void): void {
    this.events.off(event, callback);
  }

  /** Calls the listener behind `evt` with `args`, logging instead of throwing (Obsidian's internal safe-call). */
  tryTrigger(evt: EventRef, args: unknown[]): void {
    tryTriggerRef(evt, args);
  }

  /**
   * Trigger a workspace event, dispatching to all registered callbacks.
   */
  trigger(event: string, ...args: unknown[]): void {
    // 'hover-link' is how a plugin asks for a preview. In Obsidian the core
    // "Page preview" plugin listens; here it goes to the popover. Listeners
    // still receive it, since plugins may observe each other's hover events.
    if (event === 'hover-link') {
      const request = hoverLinkEventToRequest(args[0]);
      if (request) requestHoverPreview(request);
    }
    this.events.trigger(event, ...args);
  }

  /**
   * Execute a callback when the workspace layout is ready.
   * In Slatebase, plugins load after FCP, so the layout is always ready — per
   * Obsidian's documented semantics ("called when the layout is ready, or
   * immediately if the layout is already ready"), the callback therefore runs
   * synchronously, in the same tick as the call. Deferring it (e.g. to a
   * microtask) would open a timing gap real Obsidian doesn't have: plugins
   * that build DOM off a container captured just before the call can find it
   * replaced/removed by the time a deferred callback finally runs, since
   * unrelated app work (React re-renders, other plugins loading) gets a
   * chance to run in between.
   * Both sync throws and async rejections are caught to prevent unhandled errors.
   *
   * Plugin-id tagging for createEl() calls made inside `callback` is handled
   * by the per-plugin `scopeForPlugin()` wrapper applied to `app.workspace` in
   * AppShim — not here, since this method has no way to know which plugin is
   * calling it.
   */
  onLayoutReady(callback: () => void): void {
    // Called from inside a plugin's onload(): the plugin may still be setting up what the callback needs.
    if (deferUntilOnloadReturns(() => this.onLayoutReady(callback))) return;
    try {
      const result: unknown = callback();
      // If the callback returns a Promise (async function), catch its rejection too
      if (result && typeof (result as { catch?: unknown }).catch === 'function') {
        (result as Promise<unknown>).catch((err: unknown) => {
          console.error('[WorkspaceShim] onLayoutReady async callback rejected:', err);
        });
      }
    } catch (err) {
      console.error('[WorkspaceShim] onLayoutReady callback threw:', err);
    }
  }

  /**
   * Update the active file state externally.
   * Emits 'file-open' and 'active-leaf-change' events when the active file changes.
   * Also updates activeLeaf with a synthetic leaf so plugins accessing
   * workspace.activeLeaf get a valid object instead of null.
   */
  setActiveFile(file: TFile | null): void {
    const previousFile = this.activeFile;
    this.activeFile = file;

    // Update activeLeaf: reuse or create a synthetic leaf for regular file tabs
    if (file !== null) {
      if (!this.fileLeaf && this.viewRegistry && this.app) {
        this.fileLeaf = this.viewRegistry.createLeaf(this.app, 'main');
      }
      if (this.fileLeaf) {
        // Memoized per view instance so repeated pre-mount reads return the
        // same placeholder rather than a fresh detached div each time.
        let containerElFallback: HTMLElement | null = null;
        // Attach a minimal view-like object with the file reference.
        // containerEl is a getter (not a snapshot) because plugins may read
        // activeLeaf.view.containerEl before or after the CM6 editor mounts
        // (React effect ordering isn't guaranteed relative to this call) —
        // it must always reflect whatever editor is currently live.
        (this.fileLeaf as unknown as SyntheticFileLeafView).view = {
          leaf: this.fileLeaf,
          file,
          getViewType: () => 'markdown',
          getMode: () => 'source',
          // Real Obsidian's MarkdownView always implements this View surface —
          // plugins routinely call these off the active leaf without checking
          // they're implemented first (obsidian-git's active-leaf-change handler
          // and Mind Map's activeLeafPath/activeLeafName both do, for getState()
          // and getDisplayText() respectively). Implementing the whole small
          // surface at once avoids fixing this one method at a time.
          getDisplayText: () => file?.basename ?? file?.name ?? 'Untitled',
          getIcon: () => 'document',
          getState: () => ({ file: file?.path ?? null, mode: 'source', source: true }),
          setState: syntheticViewSetState,
          getEphemeralState: () => ({}),
          setEphemeralState: syntheticViewSetEphemeralState,
          get containerEl() {
            return getActiveEditorContainerEl() ?? (containerElFallback ??= createMarkdownSourceViewPlaceholder());
          },
          onClose: async () => {},
          onunload: () => {},
        };
        // Plugins find note views with `getLeavesOfType('markdown')` and then test `view instanceof MarkdownView`
        // (Breadcrumbs skips every leaf that fails it). The view of a note leaf is a MarkdownView in Obsidian, so
        // it gets the real prototype chain; the own members above stay in front of it.
        const MarkdownViewClass = (window as unknown as { obsidian?: { MarkdownView?: { prototype: object } } }).obsidian?.MarkdownView;
        if (MarkdownViewClass) {
          Object.setPrototypeOf((this.fileLeaf as unknown as SyntheticFileLeafView).view, MarkdownViewClass.prototype);
        }
        this.markActive(this.fileLeaf);
      }
    } else {
      // Real Obsidian's active leaf is (almost) never null — even with no file
      // open there's a leaf with view type "empty". getOrCreateEmptyLeaf()
      // returns null only when there's truly no leaf infrastructure available
      // (no ViewRegistry/app attached) to hand plugins anything.
      this.markActive(this.getOrCreateEmptyLeaf());
    }

    // Only emit events if the file actually changed
    if (previousFile !== file) {
      this.events.trigger('active-leaf-change', this.activeLeaf);
      if (file !== null) {
        this.events.trigger('file-open', file);
      }
    }
  }

  /**
   * Return a leaf with an "empty" view (creating the shared fallback leaf on
   * demand if none exists yet), or null if there's no ViewRegistry/app to
   * create one with.
   *
   * Real Obsidian's active leaf is (almost) never null — plugins routinely
   * dereference `leaf.view` without checking `leaf` itself (Excalidraw's
   * `isUnwantedLeaf()`/`onActiveLeafChangeHandler` both do), so anywhere we'd
   * otherwise hand a plugin a bare `null` leaf, this should be used instead.
   */
  getOrCreateEmptyLeaf(): WorkspaceLeaf | null {
    if (!this.fileLeaf) {
      if (!this.viewRegistry || !this.app) return null;
      this.fileLeaf = this.viewRegistry.createLeaf(this.app, 'main');
    }
    let emptyContainerElFallback: HTMLElement | null = null;
    (this.fileLeaf as unknown as SyntheticFileLeafView).view = {
      leaf: this.fileLeaf,
      file: null,
      getViewType: () => 'empty',
      getMode: () => 'source',
      getDisplayText: () => 'New tab',
      getIcon: () => 'file',
      getState: () => ({ file: null }),
      setState: syntheticViewSetState,
      getEphemeralState: () => ({}),
      setEphemeralState: syntheticViewSetEphemeralState,
      get containerEl() {
        return getActiveEditorContainerEl() ?? (emptyContainerElFallback ??= createMarkdownSourceViewPlaceholder());
      },
      onClose: async () => {},
      onunload: () => {},
    };
    return this.fileLeaf;
  }

  // ─── View Registration & Leaf Management ──────────────────────────────────

  /**
   * Register a custom view type with its factory function.
   * Plugins call this in onload() to register their views.
   *
   * @param viewType - Unique string identifier for the view type
   * @param creator - Factory function that creates a view instance given a leaf
   * @param pluginId - Optional plugin ID for ownership tracking
   */
  registerView(viewType: string, creator: (leaf: WorkspaceLeaf) => unknown, pluginId?: string): void {
    if (!this.viewRegistry) {
      warnOnce(
        `WorkspaceShim.registerView.notAttached::${viewType}`,
        `[WorkspaceShim] registerView("${viewType}") called before ViewRegistry attached — no-op.`,
      );
      return;
    }
    this.viewRegistry.registerView(viewType, creator, pluginId ?? 'unknown');
  }

  /**
   * Get or create a workspace leaf for hosting a view.
   *
   * - If `newLeaf === true`: always creates a new leaf with location 'main'.
   * - If `newLeaf` is falsy/undefined: returns an existing empty leaf, or creates a new
   *   leaf with location 'main' if none available.
   *
   * Every leaf returned here carries the built-in empty-state view stubbed on by
   * `withEmptyView()` — real Obsidian's active leaf is (almost) never null, and plugins
   * (Excalidraw's `openLeaf()` is one) routinely call `leaf.view.getViewType()` right
   * after `getLeaf()`, before `setViewState()` gets a chance to attach a real view.
   */
  getLeaf(newLeaf?: boolean | string): WorkspaceLeaf {
    if (!this.viewRegistry) {
      return this.withEmptyView(this.leafRegistry().createLeaf(this.app, 'main'));
    }

    // getLeaf('split') — real split into a new pane. requestPaneSplit flips the
    // active pane to a fresh empty one, so the leaf's subsequent setViewState
    // (or the plugin opening a file into it) lands in that new pane via the
    // useTabContext bridge. Obsidian's 'split' defaults to a side-by-side
    // (vertical-divider) split → our 'horizontal' direction. Falls back to a
    // plain new tab when no pane listener is mounted (requestPaneSplit → false).
    if (newLeaf === 'split') {
      requestPaneSplit('horizontal');
      return this.withEmptyView(this.viewRegistry.createLeaf(this.app, 'main'));
    }

    if (newLeaf === true || newLeaf === 'tab' || newLeaf === 'window') {
      return this.withEmptyView(this.viewRegistry.createLeaf(this.app, 'main'));
    }

    // Find an existing leaf that's still idle (never assigned, or still on the empty view)
    const allLeaves = this.viewRegistry.getAllLeaves();
    const emptyLeaf = allLeaves.find(isReusableEmptyLeaf);
    if (emptyLeaf) {
      return this.withEmptyView(emptyLeaf);
    }

    return this.withEmptyView(this.viewRegistry.createLeaf(this.app, 'main'));
  }

  /** Stubs the built-in empty-state view onto `leaf` if it doesn't have a view yet. */
  private withEmptyView(leaf: WorkspaceLeaf): WorkspaceLeaf {
    this.adoptOrphanLeaf(leaf);
    if (leaf.view !== null) return leaf;
    (leaf as unknown as EmptyLeafView).view = {
      leaf,
      file: null,
      getViewType: () => 'empty',
      getDisplayText: () => 'New tab',
      getIcon: () => 'file',
      getState: () => ({}),
      setState: syntheticViewSetState,
      getEphemeralState: () => ({}),
      setEphemeralState: syntheticViewSetEphemeralState,
      containerEl: document.createElement('div'),
      onClose: async () => {},
      onunload: () => {},
    };
    return leaf;
  }

  /**
   * Get or create a leaf in the right sidebar (Context Panel).
   * Creates a leaf with location 'right-sidebar'.
   */
  getRightLeaf(_split?: boolean): WorkspaceLeaf {  
    return this.adoptOrphanLeaf(this.leafRegistry().createLeaf(this.app, 'right-sidebar'));
  }

  /**
   * Get or create a leaf in the left sidebar.
   * Creates a leaf with location 'left-sidebar'.
   */
  getLeftLeaf(_split?: boolean): WorkspaceLeaf {
    return this.adoptOrphanLeaf(this.leafRegistry().createLeaf(this.app, 'left-sidebar'));
  }

  /**
   * Get-or-create a leaf of the given view type in a sidebar (Obsidian API
   * since 1.7.2) — the public shorthand for the get-existing-or-create-new
   * pattern plugins previously had to write by hand against
   * `getLeavesOfType()` + `getRightLeaf()`/`getLeftLeaf()`.
   *
   * Reuses an existing leaf of the type only if it's already in the
   * requested sidebar — a leaf opened on the other side is left alone and a
   * new one is created for `side`, matching real Obsidian's per-side leaves.
   */
  async ensureSideLeaf(
    viewType: string,
    side: Side,
    options?: { active?: boolean; reveal?: boolean; split?: boolean; state?: Record<string, unknown> },
  ): Promise<WorkspaceLeaf> {
    // shortcut: 'primary'/'secondary' always map to left/right; real Obsidian mirrors them in RTL
    // layouts, Slatebase has no mirrored sidebar. Upgrade if RTL layouts are added.
    const isLeft = side === 'left' || side === 'primary';
    const location = isLeft ? 'left-sidebar' : 'right-sidebar';
    const existing = this.getLeavesOfType(viewType).find(l => l.location === location);
    if (existing) {
      if (options?.reveal !== false) this.revealLeaf(existing);
      return existing;
    }

    const leaf = isLeft ? this.getLeftLeaf(options?.split) : this.getRightLeaf(options?.split);
    await leaf.setViewState({ type: viewType, active: options?.active, state: options?.state });
    if (options?.reveal !== false) this.revealLeaf(leaf);
    return leaf;
  }

  /**
   * Returns the currently active leaf, or null if no tab is active.
   */
  getActiveLeaf(): WorkspaceLeaf | null {
    return this.activeLeaf;
  }

  /**
   * Set the given leaf as the active leaf.
   * Activates the associated tab. Warns if the leaf is unknown.
   */
  setActiveLeaf(leaf: WorkspaceLeaf): void {
    if (!this.viewRegistry) {
      warnOnce('WorkspaceShim.setActiveLeaf.notAttached', '[WorkspaceShim] setActiveLeaf called before ViewRegistry attached — no-op.');
      return;
    }

    const allLeaves = this.viewRegistry.getAllLeaves();
    if (!allLeaves.includes(leaf)) {
      warnOnce('WorkspaceShim.setActiveLeaf.unknownLeaf', '[WorkspaceShim] setActiveLeaf called with unknown leaf — no-op.');
      return;
    }

    this.adoptOrphanLeaf(leaf);
    this.activeLeaf = leaf;
    // Sidebar leaves (e.g. a plugin revealing its own Context Panel toolbar)
    // must not steal "most recent main leaf" status — see the field doc comment.
    if (leaf.location === 'main') {
      this.mostRecentMainLeaf = leaf;
    }
    leaf.activeTime = Date.now();
    this.events.trigger('active-leaf-change', leaf);
  }

  /**
   * Deprecated alias of `getLeaf(false)` — obsidian.d.ts: "use getLeaf(false)
   * instead which does the same thing". Reuses an idle leaf rather than
   * always opening a new tab.
   */
  getUnpinnedLeaf(): WorkspaceLeaf {
    return this.getLeaf(false);
  }

  /**
   * Reveal (activate/focus) a leaf.
   * For main leaves, sets it as the active leaf (triggering tab activation).
   * For sidebar leaves, sets it as the active leaf (triggering section activation).
   * Silently ignores unknown leaves.
   */
  revealLeaf(leaf: WorkspaceLeaf): void {
    if (!this.viewRegistry) return;
    const allLeaves = this.viewRegistry.getAllLeaves();
    if (!allLeaves.includes(leaf)) return;
    this.setActiveLeaf(leaf);
  }

  /**
   * Create a new leaf by splitting an existing leaf into a REAL pane.
   *
   * `requestPaneSplit` flips the active pane to a fresh empty one; the leaf
   * returned here then has its view opened into that new pane (the
   * useTabContext bridge routes an opened tab to whichever pane is active).
   * Obsidian's `direction` names the DIVIDER: `'vertical'` = side-by-side
   * panes (a vertical divider) → our `'horizontal'`; `'horizontal'` = stacked
   * panes → our `'vertical'`. Falls back to a plain new tab when no pane
   * listener is mounted (`requestPaneSplit` returns false), preserving the
   * pre-Phase-5 behaviour in tests and headless contexts.
   */
  createLeafBySplit(_leaf: WorkspaceLeaf, direction: 'horizontal' | 'vertical' = 'vertical'): WorkspaceLeaf {
    const split = requestPaneSplit(obsidianToPaneDirection(direction));
    if (!split) {
      debugOnce('WorkspaceShim.createLeafBySplit.fallback', '[WorkspaceShim] createLeafBySplit: no pane host mounted — created a new tab instead.');
    }
    return this.withEmptyView(this.leafRegistry().createLeaf(this.app, 'main'));
  }

  /**
   * Opens a copy of `leaf` (same view type and state) in a new leaf. `getViewState()` is what makes
   * the copy show the same file or view.
   *
   * Both of Obsidian's call forms work: `(leaf, direction?)` splits the pane in that direction
   * (`'vertical'` default); `(leaf, leafType, direction?)` opens a tab for `false`/`'tab'`, and
   * splits for `true`/`'split'`. `'window'` has no popout windows to go to and opens a tab.
   */
  async duplicateLeaf(
    leaf: WorkspaceLeaf,
    typeOrDirection?: boolean | string,
    direction?: 'horizontal' | 'vertical',
  ): Promise<WorkspaceLeaf> {
    const isDirection = typeOrDirection === 'horizontal' || typeOrDirection === 'vertical';
    const split = isDirection || typeOrDirection === true || typeOrDirection === 'split';
    const dir = isDirection ? (typeOrDirection as 'horizontal' | 'vertical') : (direction ?? 'vertical');
    const copy = split ? this.createLeafBySplit(leaf, dir) : this.getLeaf('tab');
    await copy.setViewState(leaf.getViewState());
    return copy;
  }

  /**
   * Fills `menu` with the actions Obsidian offers on a link: open in a new tab, open to the right.
   * Plugins hook this (via `monkey-around`) to add their own entries, so the base entries must exist.
   *
   * @param menu - The menu to add the items to
   * @param linktext - The link target (`Note#Heading`)
   * @param sourcePath - Path of the note the link is in
   * @returns `true`: the entries were added
   */
  handleLinkContextMenu(
    menu: { addItem(cb: (item: { setTitle(t: string): unknown; setIcon(i: string | null): unknown; onClick(fn: () => void): unknown }) => void): unknown },
    linktext: string,
    sourcePath: string,
  ): boolean {
    menu.addItem((item) => {
      item.setTitle(translateNow('commonUi.c_openNewTab'))
      item.setIcon('lucide-file-plus')
      item.onClick(() => { void this.openLinkText(linktext, sourcePath, 'tab'); })
    });
    menu.addItem((item) => {
      item.setTitle(translateNow('splitPanes.splitRight'))
      item.setIcon('lucide-separator-vertical')
      item.onClick(() => { void this.openLinkText(linktext, sourcePath, 'split'); })
    });
    return true;
  }

  /**
   * Split the active leaf into a REAL pane (see `createLeafBySplit`). Obsidian
   * defaults `splitActiveLeaf()` to a `'vertical'` divider (side-by-side).
   */
  splitActiveLeaf(direction: 'horizontal' | 'vertical' = 'vertical'): WorkspaceLeaf {
    const split = requestPaneSplit(obsidianToPaneDirection(direction));
    if (!split) {
      debugOnce('WorkspaceShim.splitActiveLeaf.fallback', '[WorkspaceShim] splitActiveLeaf: no pane host mounted — created a new tab instead.');
    }
    return this.withEmptyView(this.leafRegistry().createLeaf(this.app, 'main'));
  }

  /**
   * Get all leaves that have a view of the given type.
   */
  getLeavesOfType(viewType: string): WorkspaceLeaf[] {
    if (viewType === 'file-explorer') {
      const leaf = this.getOrCreateFileExplorerLeaf();
      return leaf ? [leaf] : [];
    }
    if (!this.viewRegistry) return [];
    return this.viewRegistry.getLeavesOfType(viewType);
  }

  /**
   * Lazily builds the singleton leaf for `getLeavesOfType('file-explorer')`
   * (Iconize's real access path, per docs/PLUGIN-COMPAT.md). Deliberately built
   * with `new WorkspaceLeaf(...)` rather than `viewRegistry.createLeaf()`:
   * the latter adds the leaf to `ViewRegistry`'s tracked `leaves` map, and
   * `ViewRegistry.clear()` — called on every vault switch — unconditionally
   * calls `view.containerEl.remove()` on every tracked leaf. This leaf's
   * `fileItems`/`containerEl` never need that lifecycle (they read the live,
   * module-global DOM registry directly), so staying outside the tracked map
   * avoids that footgun entirely rather than working around it.
   */
  private getOrCreateFileExplorerLeaf(): WorkspaceLeaf | null {
    if (!this.fileExplorerLeaf) {
      if (!this.viewRegistry || !this.app) return null;
      const raw = new WorkspaceLeaf(this.app, this.viewRegistry, 'left-sidebar');
      (raw as unknown as { view: unknown }).view = createFileExplorerView();
      this.fileExplorerLeaf = WorkspaceLeaf.wrapWithProxy(raw);
    }
    return this.fileExplorerLeaf;
  }

  /**
   * Get the active view if it is an instance of the given class.
   * Returns the view cast to T if the active leaf's view matches, null otherwise.
   *
   * Special case: When plugins request MarkdownView and a file is actively being edited,
   * we build one by constructing the REAL `window.obsidian.MarkdownView` (the
   * Component -> View -> ItemView -> FileView -> MarkdownView chain from
   * install-globals.ts) against the shared fileLeaf, so the result is a genuine
   * `instanceof MarkdownView` with working registerEvent/registerDomEvent/addChild —
   * not a disconnected lookalike. This allows plugins like Templater and Editor
   * Toolbar to access the editor via the standard Obsidian pattern.
   *
   * The same view is also returned for `ItemView`/`FileView` — real Obsidian's
   * MarkdownView descends from both, so plugins commonly probe with a generic base
   * class (Editing Toolbar calls `getActiveViewOfType(ItemView)`, not `MarkdownView`,
   * to also cover canvas/excalidraw).
   */
  getActiveViewOfType<T>(viewClass: new (...args: unknown[]) => T): T | null {
    if (this.activeLeaf?.view instanceof viewClass) {
      return this.activeLeaf.view as T;
    }

    const obsidian = (window as unknown as { obsidian?: Record<string, unknown> }).obsidian;
    const MarkdownViewClass = obsidian?.MarkdownView as (new (leaf: unknown) => object) | undefined;
    const isMarkdownViewFamily =
      !!MarkdownViewClass &&
      (viewClass === (MarkdownViewClass as unknown) || viewClass === obsidian?.FileView || viewClass === obsidian?.ItemView);

    // If requesting MarkdownView (or one of its Obsidian ancestor classes) and we
    // have an active file and a leaf to build it against, construct one.
    if (isMarkdownViewFamily) {
      const mdView = this.buildMarkdownView();
      if (mdView) return mdView as unknown as T;
    }

    return null;
  }

  /**
   * Builds a fresh `window.obsidian.MarkdownView` instance (the real
   * Component -> View -> ItemView -> FileView -> MarkdownView chain from
   * install-globals.ts) bound to the shared `fileLeaf`, reflecting whatever
   * file/editor is currently active. Returns null if there's no active file,
   * no fileLeaf, or the MarkdownView class hasn't been installed yet.
   *
   * Built fresh on every call — like `getActiveViewOfType`'s containerEl
   * snapshot below, this must stay accurate whether or not the CM6 editor
   * has mounted yet, so nothing here is cached across calls.
   */
  private buildMarkdownView(): unknown | null {
    const obsidian = (window as unknown as { obsidian?: Record<string, unknown> }).obsidian;
    const MarkdownViewClass = obsidian?.MarkdownView as (new (leaf: unknown) => object) | undefined;
    if (!MarkdownViewClass || !this.activeFile || !this.fileLeaf) return null;

    const mdView = new MarkdownViewClass(this.fileLeaf) as unknown as { file: TFile | null; containerEl: HTMLElement; contentEl?: HTMLElement };
    mdView.file = this.activeFile;
    const liveContainer = getActiveEditorContainerEl();
    if (liveContainer) {
      // Snapshot the live editor container — fresh per call, so this stays
      // accurate whether or not the CM6 editor has mounted yet.
      mdView.containerEl = liveContainer;
    } else if (mdView.contentEl) {
      // No real editor mounted yet. Real Obsidian's leaf DOM skeleton — including
      // the `.markdown-source-view` marker plugins query for an insertion point
      // (e.g. "Editing Toolbar" builds its floating selection toolbar off
      // `containerEl.querySelector('.markdown-source-view')`) — exists
      // synchronously, before the CM6 instance inside it finishes initializing.
      // Without this, that query returns null during a plugin's synchronous
      // onload()/onLayoutReady() init. Plugins treat that as "nothing to attach
      // to yet" and skip their setup, but — unlike the active-leaf-change/
      // layout-change re-fire below — never get a signal to retry once the real
      // editor mounts, leaving a field like a cached toolbar element permanently
      // unset and throwing the next time selection handling reads it.
      const placeholder = document.createElement('div');
      placeholder.className = 'markdown-source-view mod-cm6';
      mdView.contentEl.appendChild(placeholder);
    }
    return mdView;
  }

  /**
   * Returns the active leaf's view if it is a FileView, or null.
   *
   * Undocumented internal Obsidian API — several plugins call it as a shortcut
   * for `getActiveViewOfType(FileView)` instead of importing FileView themselves.
   */
  getActiveFileView(): unknown {
    const obsidian = (window as unknown as { obsidian?: Record<string, unknown> }).obsidian;
    const FileViewClass = obsidian?.FileView as (new (...args: unknown[]) => object) | undefined;
    if (!FileViewClass) return null;
    return this.getActiveViewOfType(FileViewClass);
  }

  /**
   * Iterate over all active leaves (main + sidebar), calling the callback for each.
   * Only yields leaves that have a view with a containerEl (plugins expect this).
   * If a callback throws, the error is logged and iteration continues.
   */
  iterateAllLeaves(callback: (leaf: WorkspaceLeaf) => void): void {
    if (!this.viewRegistry) return;
    const allLeaves = this.viewRegistry.getAllLeaves();
    for (const leaf of allLeaves) {
      if (!leaf.view || !leaf.view.containerEl) continue;
      try {
        callback(leaf);
      } catch (err) {
        console.error('[WorkspaceShim] iterateAllLeaves: callback threw for leaf:', err);
      }
    }
  }

  /**
   * Iterate over root (main area) leaves only, calling the callback for each.
   * Excludes sidebar leaves created via getRightLeaf()/getLeftLeaf().
   * If a callback throws, the error is logged and iteration continues.
   */
  iterateRootLeaves(callback: (leaf: WorkspaceLeaf) => void): void {
    if (!this.viewRegistry) return;
    const mainLeaves = this.viewRegistry.getMainLeaves();
    for (const leaf of mainLeaves) {
      try {
        callback(leaf);
      } catch (err) {
        console.error('[WorkspaceShim] iterateRootLeaves: callback threw for leaf:', err);
      }
    }
  }

  /**
   * Calls `callback` for every leaf below `item` (all leaves without one) and stops at the first
   * truthy return, which it passes on as `true`. Obsidian swapped the parameters over time
   * (`(callback, item)` before 0.15, `(item, callback)` since); both orders work, as Hover Editor
   * relies on. `item` may be a plugin's own split (`createLeafInParent()`), walked by its children.
   */
  iterateLeaves(a: unknown, b?: unknown): boolean {
    const callback = (typeof a === 'function' ? a : b) as ((leaf: WorkspaceLeaf) => unknown) | undefined;
    const item = typeof a === 'function' ? b : a;
    if (typeof callback !== 'function') {
      warnOnce('WorkspaceShim.iterateLeaves.noCallback', '[WorkspaceShim] iterateLeaves() called without a callback; nothing iterated.');
      return false;
    }
    if (!item) {
      for (const leaf of this.viewRegistry?.getAllLeaves() ?? []) if (callback(leaf)) return true;
      return false;
    }
    const walk = (node: unknown): boolean => {
      if (node instanceof WorkspaceLeaf) return Boolean(callback(node));
      const children = (node as { children?: unknown }).children;
      if (Array.isArray(children)) for (const child of children) if (walk(child)) return true;
      return false;
    };
    return walk(item);
  }

  /**
   * @deprecated Legacy pre-refactor Obsidian API for manually signaling a
   * layout change. Superseded by the 'layout-change' event, which Slatebase
   * already fires automatically from leaf/tab operations — this is a thin
   * pass-through for plugins that call it directly instead of listening.
   */
  onLayoutChange(): void {
    this.events.trigger('layout-change');
  }

  /**
   * Iterate over legacy CM5 editor instances. Slatebase's editor is CM6-only —
   * there is no CM5 instance to hand back, so the callback is never invoked.
   */
  iterateCodeMirrors(_callback: (cm: unknown) => void): void {
    debugOnce('WorkspaceShim.iterateCodeMirrors', '[WorkspaceShim] iterateCodeMirrors: Slatebase has no legacy CM5 editor instances — callback not invoked.');
  }

  /**
   * Detach (close) all leaves of the given view type.
   * Emits `layout-change` after leaves are detached.
   */
  detachLeavesOfType(viewType: string): void {
    if (!this.viewRegistry) return;
    void this.viewRegistry.detachLeavesOfType(viewType);
    this.events.trigger('layout-change');
  }

  /**
   * Get the ViewRegistry instance (for external access by PluginProvider).
   */
  getViewRegistry(): ViewRegistry | null {
    return this.viewRegistry;
  }

  /**
   * Set the active leaf internally (called by the event bridge when tab changes).
   * Does not emit events — used for synchronizing state from external tab changes.
   *
   * Only ever called for the main tab bar (file tabs and main-area plugin view
   * tabs — see plugin-event-bridge.ts), never for Context Panel/sidebar leaves,
   * so it's always safe to update mostRecentMainLeaf alongside activeLeaf here.
   */
  setActiveLeafInternal(leaf: WorkspaceLeaf | null): void {
    this.markActive(leaf);
  }

  /** Single place that makes a leaf the active (and most recent main) one and stamps `activeTime`. */
  private markActive(leaf: WorkspaceLeaf | null): void {
    if (leaf) {
      this.adoptOrphanLeaf(leaf);
      leaf.activeTime = Date.now();
    }
    this.activeLeaf = leaf;
    this.mostRecentMainLeaf = leaf;
  }

  // ─── Link Navigation ──────────────────────────────────────────────────────────

  /**
   * Set the vault's directory tree for link resolution.
   * Called by the PluginProvider when the tree changes.
   */
  setDirectoryTree(tree: DirectoryTree | null): void {
    this.directoryTree = tree;
  }

  /**
   * Set the callback for opening a file by path.
   * Called by the PluginProvider to wire to tabActions/OPEN_TAB.
   */
  setOnOpenFile(callback: ((filePath: string) => void) | null): void {
    this.onOpenFile = callback;
  }

  /**
   * Set the textarea element for the editor shim.
   * Called by the PluginEventBridge when the active editor textarea changes.
   */
  setEditorTextarea(textarea: HTMLTextAreaElement | null): void {
    this.editorShim.setTextarea(textarea);
  }

  /**
   * Open a file directly by its exact path (no wikilink resolution).
   * Used by WorkspaceLeaf.openFile() for newly created files that may not
   * yet be in the directory tree.
   */
  openFileDirectly(filePath: string): void {
    if (!filePath) return;
    if (this.onOpenFile) {
      this.onOpenFile(filePath);
    }
  }

  /**
   * Open a link the way Obsidian's `Workspace.openLinkText` does.
   *
   * - Empty `linkText` is a no-op.
   * - A `#heading` / `#^block` part is not part of the file name and is dropped before resolving.
   * - `sourcePath` (the note containing the link) breaks ties between same-named files in favour
   *   of the one in the same folder.
   * - A link to a note that does not exist creates it (`FileManager.createNewNote`), then opens it.
   * - `newLeaf === 'split'` opens in a new pane to the right; other values open as a tab, which is
   *   what Slatebase always does (it has no reusable "current leaf" to replace).
   *
   * @param linkText - The link target (`Note`, `folder/Note#Heading`)
   * @param sourcePath - Path of the file the link is in, used to resolve relative targets
   * @param newLeaf - Where to open: `'split'` splits, anything else opens a tab
   */
  async openLinkText(linkText: string, sourcePath: string, newLeaf?: boolean | string): Promise<void> {
    if (!linkText || !linkText.trim()) return;

    const linkpath = linkText.split('#')[0]!.trim();
    // A pure `[[#Heading]]` link points into the source note itself.
    const target = linkpath === '' ? sourcePath : linkpath;
    if (!target) return;

    let resolved = linkpath === '' ? sourcePath : resolveWikilinkTarget(target, this.directoryTree, sourcePath || undefined);
    if (!resolved) {
      resolved = await this.createMissingNote(target, sourcePath);
      if (!resolved) return;
    }

    if (newLeaf === 'split') requestPaneSplit('horizontal');
    if (this.onOpenFile) {
      this.onOpenFile(resolved);
    }
  }

  /** Creates the note a link points to (Obsidian does this when such a link is followed); null if that is not possible. */
  private async createMissingNote(linkpath: string, sourcePath: string): Promise<string | null> {
    const app = this.app as {
      fileManager?: { createNewNote?: (opts: { name?: string; sourcePath?: string }) => Promise<{ path: string }> };
      vault?: { create?: (path: string, data: string) => Promise<{ path: string }> };
    } | null;
    try {
      if (!linkpath.includes('/') && app?.fileManager?.createNewNote) {
        return (await app.fileManager.createNewNote({ name: linkpath, sourcePath })).path;
      }
      if (app?.vault?.create) {
        return (await app.vault.create(/\.[A-Za-z0-9]+$/.test(linkpath) ? linkpath : `${linkpath}.md`, '')).path;
      }
    } catch (err) {
      warnOnce(
        `WorkspaceShim.openLinkText.create::${linkpath}`,
        `[WorkspaceShim] openLinkText: "${linkpath}" does not exist and could not be created:`,
        err,
      );
      return null;
    }
    warnOnce(
      `WorkspaceShim.openLinkText.unresolved::${linkpath}`,
      `[WorkspaceShim] openLinkText: could not resolve "${linkpath}" — no matching file in vault.`,
    );
    return null;
  }

  /**
   * Remove all event listeners. Used during cleanup/deactivation.
   */
  removeAllListeners(): void {
    this.events.removeAllListeners();
  }

  /**
   * The workspace container element.
   * Plugins may append DOM elements here (e.g. LiveSync status div).
   * We use a hidden, off-screen container so plugin DOM operations
   * don't affect the visible layout of the Slatebase UI.
   * Includes stub child elements that plugins expect to find via querySelector.
   */
  readonly containerEl: HTMLElement = (() => {
    const el = document.createElement('div')
    el.className = 'workspace-plugin-container'
    el.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none;'
    // LiveSync and other plugins look for .status-bar to position their status icons
    const statusBar = document.createElement('div')
    statusBar.className = 'status-bar'
    el.appendChild(statusBar)
    // Some plugins look for .workspace-split or .mod-root
    const workspaceSplit = document.createElement('div')
    workspaceSplit.className = 'workspace-split mod-root'
    el.appendChild(workspaceSplit)
    document.body.appendChild(el)
    // Also ensure a .status-bar exists at document.body level for plugins
    // that search globally via document.querySelector('.status-bar')
    if (!document.querySelector('body > .status-bar')) {
      const globalStatusBar = document.createElement('div')
      globalStatusBar.className = 'status-bar'
      globalStatusBar.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:0;height:0;overflow:hidden;pointer-events:none;'
      document.body.appendChild(globalStatusBar)
    }
    return el
  })();

  /**
   * Get the most recently active leaf in the MAIN area (mirrors real Obsidian's
   * `getMostRecentLeaf(root = this.rootSplit)`, which explicitly excludes
   * sidebar leaves). Used by LiveSync for getting the active editing context,
   * and by plugins with their own sidebar toolbar (Advanced Tables) to find
   * "the editor to act on" even while the click that triggered them happened
   * inside the sidebar — see the `mostRecentMainLeaf` field doc comment.
   *
   * When that leaf is the native file editor, its `.view` is rebuilt as a real
   * `MarkdownView` instance on every call (not the plain duck-typed object
   * `setActiveFile` stores there) so `instanceof MarkdownView` checks succeed —
   * the same construction `getActiveViewOfType(MarkdownView)` uses.
   */
  getMostRecentLeaf(): WorkspaceLeaf | null {
    const leaf = this.mostRecentMainLeaf ?? this.activeLeaf;
    if (leaf && leaf === this.fileLeaf) {
      const mdView = this.buildMarkdownView();
      if (mdView) {
        (leaf as unknown as { view: unknown }).view = mdView;
      }
    }
    return leaf;
  }

  /**
   * Update/reconfigure options for all Markdown views.
   * Triggers re-evaluation of plugin CM6 extensions — plugins like Dataview
   * fill their extension arrays after registration and call this to apply them.
   */
  updateOptions(): void {
    refreshPluginExtensions()
  }

  /**
   * Get the filenames of the most recently opened files.
   */
  getLastOpenFiles(): string[] {
    // The open vault is the one whose plugins are running (the active vault shim); the editor's
    // fold vault is only a fallback, as it is unset until an editor has mounted.
    const shim = getActiveVaultShimRef() as { getRenderContext?: () => { vaultId?: string } } | null;
    const vaultId = shim?.getRenderContext?.().vaultId || getFoldVault();
    if (!vaultId) return [];
    return getRecentFiles().filter((entry) => entry.vaultId === vaultId).map((entry) => entry.path);
  }

  /**
   * Obsidian's internal recent-file tracker (not in the public typings; PDF++ calls it).
   * Backed by the same store as `getLastOpenFiles()`. All `show*` filters and `maxCount` are honoured;
   * images and other attachments are listed only when asked for (default off).
   */
  readonly recentFileTracker = {
    getRecentFiles: (opts?: {
      showMarkdown?: boolean;
      showCanvas?: boolean;
      showNonImageAttachments?: boolean;
      showImages?: boolean;
      showAllFileTypes?: boolean;
      maxCount?: number;
    }): string[] => {
      const showMarkdown = opts?.showMarkdown ?? true;
      const showCanvas = opts?.showCanvas ?? true;
      const showImages = opts?.showImages ?? false;
      const showNonImageAttachments = opts?.showNonImageAttachments ?? false;
      const files = this.getLastOpenFiles().filter((path) => {
        if (opts?.showAllFileTypes) return true;
        const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
        if (ext === 'md') return showMarkdown;
        if (ext === 'canvas') return showCanvas;
        return RECENT_IMAGE_EXTENSIONS.has(ext) ? showImages : showNonImageAttachments;
      });
      return opts?.maxCount !== undefined ? files.slice(0, opts.maxCount) : files;
    },
    getLastOpenFiles: (): string[] => this.getLastOpenFiles(),
    onRename: (): void => {
      warnOnce('recentFileTracker.onRename', '[WorkspaceShim] recentFileTracker.onRename() is not supported: the recent-files list follows renames on its own.');
    },
    onDelete: (): void => {
      warnOnce('recentFileTracker.onDelete', '[WorkspaceShim] recentFileTracker.onDelete() is not supported: the recent-files list follows deletions on its own.');
    },
  };

  /**
   * Request saving the workspace layout. Slatebase persists the layout (tabs, panes, panel sizes)
   * in `workspaceStore` on every change, debounced; this writes any pending change out now.
   * Kanban calls this when view settings change.
   */
  requestSaveLayout(): void {
    flushWorkspaceState();
  }

  /**
   * Obsidian's "apply this layout tree" entry point (same JSON as `getLayout()`).
   * Slatebase cannot rebuild the pane tree from here (it lives in React state), so only the
   * tabs are restored: every leaf of `main` that carries a view state is opened as a tab, the
   * layout's active leaf last. Existing tabs are not closed, and splits, sidebars and
   * pinning are not applied; a layout that needs any of that says so once in the console.
   * Resolves like the original so wrappers (make-md) keep working.
   */
  async changeLayout(layout?: unknown): Promise<void> {
    const root = layout as { main?: unknown; active?: unknown; left?: unknown; right?: unknown } | null | undefined;
    if (!root || typeof root !== 'object' || !root.main) {
      warnOnce('WorkspaceShim.changeLayout.invalid', '[WorkspaceShim] changeLayout: the layout has no "main" tree, nothing was applied.');
      return;
    }
    type Node = { id?: string; type?: string; children?: Node[]; state?: { type?: string; state?: Record<string, unknown> } };
    const leaves: Node[] = [];
    let groups = 0;
    const walk = (node: Node): void => {
      if (node.type === 'leaf') { leaves.push(node); return; }
      if (node.type === 'tabs') groups++;
      for (const child of node.children ?? []) walk(child);
    };
    walk(root.main as Node);
    const hasSidebar = [root.left, root.right].some((side) => {
      const children = (side as Node | undefined)?.children;
      return Array.isArray(children) && children.length > 0;
    });
    if (groups > 1 || hasSidebar) {
      warnOnce(
        'WorkspaceShim.changeLayout.partial',
        '[WorkspaceShim] changeLayout: only the tabs of the layout were opened. Splits, sidebars and pinned tabs are not applied.',
      );
    }
    // The active leaf goes last so it ends up as the visible tab.
    const active = typeof root.active === 'string' ? root.active : null;
    leaves.sort((a, b) => Number(a.id === active) - Number(b.id === active));
    for (const node of leaves) {
      const state = node.state;
      if (!state || typeof state.type !== 'string') continue;
      try {
        await this.getLeaf('tab').setViewState({ type: state.type, state: state.state ?? {}, active: node.id === active });
      } catch (err) {
        console.error(`[WorkspaceShim] changeLayout: could not open a "${state.type}" leaf:`, err);
      }
    }
  }

  /** Re-measure the layout: Obsidian's way to tell views the pane sizes changed. Maps to a window `resize`. */
  requestResize(): void {
    window.dispatchEvent(new Event('resize'));
  }

  /**
   * viewStateReceivers — Obsidian's array of callbacks, with its `.remove()` helper.
   * Nothing in Slatebase calls the entries: Obsidian defines no semantics for them that a
   * plugin relies on (Kanban keeps its own per-window `viewStateReceivers` and never reads
   * this one). The array is a faithful container — push/remove behave as in Obsidian — so
   * a plugin that registers and later removes a receiver leaves nothing behind.
   */
  readonly viewStateReceivers: unknown[] & { remove: (item: unknown) => void } = (() => {
    const receivers: unknown[] = [];
    return Object.assign(receivers, {
      remove: (item: unknown): void => {
        const idx = receivers.indexOf(item);
        if (idx !== -1) receivers.splice(idx, 1);
      },
    });
  })();

  /**
   * editorSuggest — Manager for registered EditorSuggest instances.
   * Kanban accesses this during suggest registration.
   * The `suggests` array is populated by plugin-context.ts when plugins call
   * registerEditorSuggest(), and the EditorSuggestManager drives the lifecycle.
   */
  private readonly _editorSuggest = {
    // Obsidian's built-in link suggest; plugins (Advanced Canvas) look up its `suggestManager`
    // here to patch `getHeadingSuggestions`. Never removed by plugin cleanup.
    suggests: [{ suggestManager: getLinkSuggestManager() }] as unknown[],
    removeSuggest: (suggest: unknown) => {
      const idx = this._editorSuggest.suggests.indexOf(suggest)
      if (idx !== -1) {
        this._editorSuggest.suggests.splice(idx, 1)
      }
    },
  }

  get editorSuggest(): { suggests: unknown[]; removeSuggest: (suggest: unknown) => void } {
    return this._editorSuggest;
  }

  /**
   * Declare that a plugin's views can produce hover previews.
   *
   * As in Obsidian this only registers the source; the preview itself appears
   * when the plugin triggers a `hover-link` event, which `trigger()` below
   * forwards to the popover.
   */
  registerHoverLinkSource(key: string, source: unknown): void {
    const info = typeof source === 'object' && source !== null
      ? (source as { display?: string; defaultMod?: boolean })
      : undefined;
    registerHoverLinkSource(key, info);
  }

  /** Withdraw a previously declared hover link source. */
  unregisterHoverLinkSource(key: string): void {
    unregisterHoverLinkSource(key);
  }

  /**
   * Read access to the declared hover-link sources, keyed by id — real
   * Obsidian's internal registry backing the "Page preview" settings list.
   * Write access happens through registerHoverLinkSource()/
   * unregisterHoverLinkSource() above; this getter just exposes the current
   * state of that same registry (hover-link-bus.ts).
   */
  get hoverLinkSources(): Record<string, { display: string; defaultMod: boolean }> {
    const out: Record<string, { display: string; defaultMod: boolean }> = {};
    for (const source of getHoverLinkSources()) {
      out[source.id] = { display: source.display, defaultMod: source.defaultMod };
    }
    return out;
  }

  /**
   * Remove a listener by the ref `on()` returned.
   *
   * This used to be a no-op on the assumption that unload cleans everything up.
   * It doesn't cover the case plugins actually use `offref` for: unsubscribing
   * while still loaded (a view closing, a feature toggled off in settings). The
   * listener kept firing for the rest of the session.
   */
  offref(ref: EventRef): void {
    this.events.offref(ref);
  }

  /**
   * Layout roots. `rootSplit` mirrors the pane tree (splits → `WorkspaceSplit`,
   * panes → `WorkspaceTabs`, see `setPaneLayout()`); it keeps its identity
   * across updates, only its `children`/`direction` are rebuilt. The sidebar
   * splits are `WorkspaceSidedock`s without a tree (Slatebase's sidebars are
   * section lists, not tab groups).
   */
  readonly rootSplit = registerMainWindowContainer(new WorkspaceRoot());
  /**
   * Container of popout windows. Slatebase has none, so `children` stays empty; plugins read
   * `floatingSplit.children` unguarded (@ophidian/core's `allContainers()`).
   */
  readonly floatingSplit = new WorkspaceFloating();
  readonly leftSplit = new WorkspaceSidedock('left');
  readonly rightSplit = new WorkspaceSidedock('right');

  /** Latest pane tree from the pane-split bridge, null until the first publish. */
  private paneTree: PaneTree | null = null;
  /** Structural signature of `paneTree` — a change fires 'layout-change'. */
  private paneLayoutSignature = '';
  /** Leaves `mirrorPaneTree()` gave a parent last time. */
  private parentedLeaves: Set<WorkspaceLeaf> = new Set();

  /**
   * Take a new pane tree and mirror it into `rootSplit` / `leaf.parent`.
   * Fires 'layout-change' only when the structure (splits, tabs, active tab)
   * changed — the tree object also changes on every edit, which is not a
   * layout change.
   */
  setPaneLayout(tree: PaneTree | null): void {
    this.paneTree = tree;
    this.refreshPaneLayout();
    const signature = tree ? paneLayoutSignature(tree) : '';
    if (signature !== this.paneLayoutSignature) {
      const first = this.paneLayoutSignature === '';
      this.paneLayoutSignature = signature;
      if (!first) this.events.trigger('layout-change');
    }
  }

  /** Re-run the mirror against the current tree, e.g. after the active leaf changed. */
  refreshPaneLayout(): void {
    if (!this.paneTree) return;
    this.parentedLeaves = mirrorPaneTree(this.rootSplit, this.paneTree, (tab, ctx) => this.leafForTab(tab, ctx), this.parentedLeaves);
  }

  /**
   * The leaf object representing a tab: the plugin view's leaf for a
   * `__view::<type>` tab, the active-file leaf for the active file tab of the
   * active pane, otherwise none (see pane-layout.ts for why).
   */
  private leafForTab(tab: TabEntry, ctx: { isActivePane: boolean; isActiveTab: boolean }): WorkspaceLeaf | null {
    const leaf = this.resolveLeafForTab(tab, ctx);
    // The tab is the source of truth for pinning; mirror it (fires `pinned-change` on a real change).
    leaf?.setPinned(Boolean(tab.pinned));
    return leaf;
  }

  private resolveLeafForTab(tab: TabEntry, ctx: { isActivePane: boolean; isActiveTab: boolean }): WorkspaceLeaf | null {
    if (tab.filePath.startsWith(VIEW_TAB_PREFIX)) {
      const viewType = tab.filePath.slice(VIEW_TAB_PREFIX.length);
      // A view tab duplicated into a second pane still has one leaf;
      // mirrorPaneTree places it in the first pane only.
      return this.viewRegistry?.getLeavesOfType(viewType).find((l) => l.location === 'main') ?? null;
    }
    if (ctx.isActivePane && ctx.isActiveTab && this.fileLeaf && this.activeFile?.path === tab.filePath) {
      return this.fileLeaf;
    }
    return null;
  }

  /**
   * `obsidian://` protocol-handler registry: the same map `registerObsidianProtocolHandler`
   * fills (protocol-handlers.ts). A handler is run for a `/obsidian?action=…` link the user
   * confirmed; one written straight into this map has no owning plugin and is not run.
   */
  readonly protocolHandlers = protocolHandlerMap;
  /**
   * Obsidian's internal protocol-handler object: plugins read `workspace.protocolHandler.handlers`
   * (CodeScript Toolkit looks up a stale handler of an earlier instance before registering). `handlers`
   * is the same read-through map as {@link protocolHandlers}.
   */
  readonly protocolHandler: { readonly handlers: Map<string, ProtocolHandler> } = { handlers: protocolHandlerMap };

  /** Obsidian's `workspace.registerObsidianProtocolHandler(action, handler)`; owned by the plugin running right now. */
  registerObsidianProtocolHandler(action: string, handler: ProtocolHandler): void {
    registerProtocolHandler(getCurrentPluginId() ?? 'unknown', action, handler);
  }

  /** Obsidian's `workspace.unregisterObsidianProtocolHandler(action, handler)`. */
  unregisterObsidianProtocolHandler(action: string, handler: ProtocolHandler): void {
    unregisterProtocolHandler(action, handler);
  }

  /** Tab groups that hold leaves outside the mirrored pane tree, one per area. */
  private readonly orphanTabs: Partial<Record<'main' | 'left' | 'right', WorkspaceTabs>> = {};

  /**
   * Gives a leaf without a layout parent one, as every leaf has in Obsidian. Sidebar leaves
   * and the shared empty/file leaf are created outside the mirrored pane tree, and plugins
   * read `leaf.parent` without a check (Vertical Tabs: `leaf.parent.isStacked`). The group
   * hangs below its area's root but is not listed in the root's `children`: Slatebase's pane
   * tree owns that list and rebuilds it. Leaves the pane tree placed keep their own parent.
   */
  private adoptOrphanLeaf(leaf: WorkspaceLeaf): WorkspaceLeaf {
    if (leaf.parent) return leaf;
    const area = leaf.location === 'left-sidebar' ? 'left' : leaf.location === 'right-sidebar' ? 'right' : 'main';
    let group = this.orphanTabs[area];
    if (!group) {
      group = new WorkspaceTabs();
      group.parent = area === 'left' ? this.leftSplit : area === 'right' ? this.rightSplit : this.rootSplit;
      this.orphanTabs[area] = group;
    }
    // Drop leaves the pane tree has placed elsewhere since, so the group does not grow forever.
    group.children = group.children.filter((child) => child.parent === group);
    if (!group.children.includes(leaf)) group.children.push(leaf);
    leaf.parent = group;
    return leaf;
  }

  private sidebarToggleTemplates: Partial<Record<'left' | 'right', HTMLElement>> = {};

  /**
   * Template for Obsidian's `workspace.leftSidebarToggleButtonEl` / `rightSidebarToggleButtonEl`.
   * Obsidian's buttons sit in its title bar; Slatebase's toggles are positioned overlay buttons
   * with other markup, so plugins that clone the button (Vertical Tabs puts clones in its own
   * header) get a button with Obsidian's class names and icon instead. The clone's click is
   * wired by the plugin (`leftSplit.toggle()`), which works.
   */
  private sidebarToggleButton(side: 'left' | 'right'): HTMLElement {
    let button = this.sidebarToggleTemplates[side];
    if (!button) {
      button = document.createElement('div');
      button.className = `clickable-icon sidebar-toggle-button mod-${side}`;
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: `svg-icon lucide-panel-${side}` })) svg.setAttribute(k, v);
      const rect = document.createElementNS(ns, 'rect');
      for (const [k, v] of Object.entries({ x: '3', y: '3', width: '18', height: '18', rx: '2' })) rect.setAttribute(k, v);
      const divider = document.createElementNS(ns, 'path');
      divider.setAttribute('d', side === 'left' ? 'M9 3v18' : 'M15 3v18');
      svg.append(rect, divider);
      button.appendChild(svg);
      this.sidebarToggleTemplates[side] = button;
    }
    return button;
  }

  /** Obsidian's left sidebar toggle button element (see `sidebarToggleButton`). */
  get leftSidebarToggleButtonEl(): HTMLElement { return this.sidebarToggleButton('left'); }
  /** Obsidian's right sidebar toggle button element (see `sidebarToggleButton`). */
  get rightSidebarToggleButtonEl(): HTMLElement { return this.sidebarToggleButton('right'); }

  /**
   * Ribbon (the vertical icon bar) — Slatebase's toolbar (`SidebarToolbar`) is
   * exactly that, so `hide()`/`show()`/`toggle()`/`collapsed` are real: a plugin
   * calling `workspace.leftRibbon.hide()` (e.g. Editing Toolbar's "Workplace
   * Fullscreen" command) hides the toolbar the same way the user's own
   * "Werkzeugleiste ein-/ausblenden" command does.
   *
   * There is one toolbar, docked to one side (`toolbarStore.position`), so only
   * the ribbon for the side it currently occupies acts; the other one reports
   * itself collapsed and its calls are no-ops — there genuinely is no bar on
   * that side to hide. Built on `WorkspaceRibbon` (rather than a plain object
   * literal) so `instanceof WorkspaceRibbon` holds; real Obsidian's
   * `WorkspaceRibbon` has no public members, so hide/show/toggle/collapsed are
   * pragmatic additions, not a deviation from the base.
   */
  readonly leftRibbon = createRibbonHandle('left');
  readonly rightRibbon = createRibbonHandle('right');

  /**
   * Open a popout window leaf. Returns the active leaf (no popout support in web).
   */
  openPopoutLeaf(): WorkspaceLeaf | null {
    // Web app cannot open popout windows — return active leaf as fallback
    return this.activeLeaf;
  }

  /**
   * The current workspace layout in Obsidian's `getLayout()` shape: `main` is
   * the pane tree as nested split/tabs/leaf nodes, one leaf per open tab
   * (see `buildLayoutJson`). Before the first pane tree arrives, an empty split.
   */
  getLayout(): Record<string, unknown> {
    if (!this.paneTree) return { main: { type: 'split', children: [] } };
    return buildLayoutJson(this.paneTree);
  }

  /**
   * All leaves in a linked-view group (`leaf.setGroup()`/`setGroupMember()`).
   */
  getGroupLeaves(group: string): WorkspaceLeaf[] {
    if (!group || !this.viewRegistry) return [];
    return this.viewRegistry.getAllLeaves().filter((leaf) => leaf.group === group);
  }

  /**
   * Retrieve a leaf by its ID (`WorkspaceLeaf.id`, stable for the leaf's lifetime).
   * Returns null when no tracked leaf has that ID. Like Obsidian, IDs are not persisted
   * across reloads, so a plugin that stored one gets null and must fall back.
   */
  getLeafById(id: string): WorkspaceLeaf | null {
    if (!this.viewRegistry) return null;
    return this.viewRegistry.getAllLeaves().find((leaf) => leaf.id === id) ?? null;
  }

  /**
   * Create a leaf in a parent split at a given index.
   *
   * Two cases. A split of Slatebase's own layout (`rootSplit` and the sidebars, a read-only
   * mirror of the pane tree) cannot take a leaf, so a new tab opens in the active pane instead.
   * A split the plugin built itself and placed in its own DOM (Hover Editor's popover:
   * `new WorkspaceSplit(app.workspace, 'vertical')`) gets a real leaf: it becomes a child of the
   * split, its element goes into the split's element, and a note opened in it is edited right
   * there (`leaf-editor-bridge.ts`).
   */
  createLeafInParent(parent: unknown, index: number): WorkspaceLeaf {
    if (parent instanceof WorkspaceParent && !this.isInSlatebaseLayout(parent) && this.viewRegistry) {
      const leaf = this.viewRegistry.createLeaf(this.app, 'plugin-split');
      const at = Math.max(0, Math.min(Number.isInteger(index) ? index : parent.children.length, parent.children.length));
      parent.children.splice(at, 0, leaf);
      leaf.parent = parent;
      const parentEl = (parent as { containerEl?: HTMLElement }).containerEl;
      if (parentEl) parentEl.insertBefore(leaf.containerEl, parentEl.children[at] ?? null);
      this.events.trigger('layout-change');
      return leaf;
    }
    debugOnce('WorkspaceShim.createLeafInParent', '[WorkspaceShim] createLeafInParent: the layout tree is read-only — created a new tab in the active pane instead.');
    return this.getLeaf(true);
  }

  /** Whether `item` hangs below `rootSplit` or a sidebar (Slatebase's layout), not a plugin's own split. */
  private isInSlatebaseLayout(item: WorkspaceItem): boolean {
    let node: WorkspaceItem | null = item;
    while (node.parent) node = node.parent;
    return node === this.rootSplit || node === this.leftSplit || node === this.rightSplit;
  }

  /**
   * Creates a Proxy-wrapped instance that intercepts access to non-emulated properties/methods.
   * Non-emulated accesses return a no-op function and log a console.warn (once per property name).
   */
  static createProxied(): WorkspaceShim & Record<string, unknown> {
    const instance = new WorkspaceShim();
    return WorkspaceShim.wrapWithProxy(instance);
  }

  /**
   * Wraps an existing WorkspaceShim instance with a Proxy for non-emulated API interception.
   */
  static wrapWithProxy(instance: WorkspaceShim): WorkspaceShim & Record<string, unknown> {
    const emulatedProperties = new Set<string | symbol>([
      'getActiveFile',
      'on',
      'off',
      'trigger',
      'tryTrigger',
      'setActiveFile',
      'getOrCreateEmptyLeaf',
      'openFileDirectly',
      'removeAllListeners',
      'setViewRegistry',
      'registerView',
      'getLeaf',
      'getRightLeaf',
      'getLeftLeaf',
      'ensureSideLeaf',
      'getActiveLeaf',
      'setActiveLeaf',
      'getUnpinnedLeaf',
      'revealLeaf',
      'createLeafBySplit',
      'splitActiveLeaf',
      'getLeavesOfType',
      'getActiveViewOfType',
      'iterateAllLeaves',
      'iterateRootLeaves',
      'iterateLeaves',
      'onLayoutChange',
      'detachLeavesOfType',
      'getViewRegistry',
      'setActiveLeafInternal',
      'setDirectoryTree',
      'setOnOpenFile',
      'setEditorTextarea',
      'activeEditor',
      'openLinkText',
      'onLayoutReady',
      'layoutReady',
      'requestSaveLayout',
      'requestResize',
      'changeLayout',
      'registerHoverLinkSource',
      'unregisterHoverLinkSource',
      'hoverLinkSources',
      'floatingSplit',
      'viewStateReceivers',
      'editorSuggest',
      'containerEl',
      'getMostRecentLeaf',
      'updateOptions',
      'getLastOpenFiles',
      'recentFileTracker',
      'offref',
      'rootSplit',
      'leftSplit',
      'rightSplit',
      'leftRibbon',
      'rightRibbon',
      'leftSidebarToggleButtonEl',
      'rightSidebarToggleButtonEl',
      'openPopoutLeaf',
      'getLayout',
      'getGroupLeaves',
      'setPaneLayout',
      'refreshPaneLayout',
      'getLeafById',
      'duplicateLeaf',
      'handleLinkContextMenu',
      'createLeafInParent',
      'getActiveFileView',
      'iterateCodeMirrors',
      'protocolHandlers',
      'protocolHandler',
      'registerObsidianProtocolHandler',
      'unregisterObsidianProtocolHandler',
      // Internal properties that should not trigger warnings
      'events',
      'activeFile',
      'activeLeaf',
      'fileLeaf',
      'viewRegistry',
      'app',
      'directoryTree',
      'onOpenFile',
    ]);

    return new Proxy(instance, {
      get(target: WorkspaceShim, prop: string | symbol): unknown {
        // Allow access to emulated properties directly. `target` (not the
        // Proxy) is passed as the receiver so getters run with `this` bound
        // to the real instance — otherwise a getter that reads `this.somePrivateField`
        // (not itself in emulatedProperties) would re-enter this trap via the
        // Proxy and get the generic no-op-function gap value instead of the
        // real field. That's exactly how `activeEditor`'s `this.editorShim`
        // read used to come back as a callable stub instead of the EditorShim,
        // crashing any plugin that then called `.hasFocus()` on it.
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
        // the native Promise resolution algorithm calls it as `then(resolve,
        // reject)` instead of just settling with the proxy, and since the no-op
        // below never calls resolve/reject, that await hangs forever. Must stay
        // a plain `undefined`, not fall into the generic callable-no-op path.
        if (prop === 'then') {
          return undefined;
        }

        // Real Object.prototype members (hasOwnProperty, toString, valueOf, …)
        // must pass through untouched — see isObjectPrototypeMember's doc comment.
        if (isObjectPrototypeMember(prop)) {
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value;
        }

        // Non-emulated property: record the gap and warn once. The workspace is
        // shared across plugins, so these accesses cannot be attributed to one.
        if (recordGapRead('Workspace', prop)) {
          console.warn(
            `[WorkspaceShim] Access to non-emulated workspace method/property "${prop}". ` +
            `Slatebase returns a no-op function here, which is truthy — feature ` +
            `detection like \`if (workspace.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`
          );
        }

        // Return a callable no-op. Invoking it means a plugin actually depended
        // on the API, which is recorded separately from the read.
        // Invocation is recorded but not warned again — the read already warned
        // once, and the call count is queryable via the registry.
        return () => {
          recordGapCall('Workspace', prop);
          return undefined;
        };
      },
    }) as WorkspaceShim & Record<string, unknown>;
  }
}
