/**
 * BasesPluginViewHost — mounts a plugin-contributed Bases view.
 *
 * When a `.base` file's active view `type` matches a `registerBasesView()`
 * registration, this host instantiates the plugin's view (via its factory),
 * drives its Component lifecycle, and attaches a `BasesQueryController` that
 * feeds it the same rows the built-in table would show. The whole thing runs
 * inside the parent `BasesView`'s ErrorBoundary and a `data-plugin-id`-scoped
 * container, so a faulty plugin view degrades to the built-in table rather
 * than crashing the tab.
 *
 * The view is mounted imperatively into a ref'd container (same pattern as
 * `PluginViewPanel`): plugin views render their own DOM, not React children.
 */

import { translateNow } from '../../i18n'
import { useEffect, useRef } from 'react'
import type { IApiClient } from '../../api'
import type { BaseDocument, BaseView } from '@slatebase/shared-contracts'
import { getBasesViewRegistrationWithOwner } from '../../plugins/compat/bases-view-registry'
import { BasesQueryController, type DrivableBasesView } from '../../plugins/compat/bases-query-controller'
import { errorOnce, warnOnce } from '../../plugins/compat/log'
import { withPluginContext } from '../../plugins/compat/plugin-execution-context'
import { warnFailure } from '../../utils/reportFailure'

export interface BasesPluginViewHostProps {
  apiClient: IApiClient
  vaultId: string
  doc: BaseDocument
  /** The active view (its `type` matches a registered plugin view). */
  view: BaseView
  /** Vault-relative path of the host note `this` refers to (the embedding note, or the base file itself when opened on its own). Absent when there is no host. */
  hostPath?: string
  /** Create a note scoped to this base (and open it); resolves to its path, or null on failure. */
  onAddItem?: (overrides?: Record<string, string>, folderOverride?: string, baseName?: string) => Promise<string | null>
  /** Store a value the plugin sets with `config.set(key, value)` in this view of the `.base` file. Absent when read-only. */
  onSetOption?: (key: string, value: unknown) => void
  /** Told after each query whether the candidate cap cut the result. */
  onTruncated?: (truncated: boolean) => void
  /** Report a query/render error upward (shown by the parent BasesView). */
  onError: (message: string) => void
}

/** A plugin view instance plus the Component lifecycle methods we drive. */
interface MountedPluginView extends DrivableBasesView {
  containerEl?: HTMLElement
  app?: unknown
  config?: unknown
  load?(): void
  unload?(): void
  onload?(): void | Promise<unknown>
  onunload?(): void
  __markLoadedByHost?(): void
}

/** The config object of the global `BasesViewConfig` class (the members the host fills). */
interface HostViewConfig {
  name: string
  setOrder?(o: string[]): void
  setSort?(s: Array<{ column: string; direction?: 'asc' | 'desc' }>): void
  setViewData?(key: string, value: unknown): void
  _displayNames?: Record<string, string>
  _onSet?: (key: string, value: unknown) => void
}

/**
 * Copies the `.base` view into the plugin's config and query controller. A plugin reads its view
 * options through `config.get(key)` / `config.getAsPropertyId(key)` (the Maps plugin reads the
 * `coordinates` marker property and its zoom/tile options), so every known view field plus the
 * `_unknown` passthrough bucket must be in the config's data map.
 */
function applyViewToConfig(config: HostViewConfig, queryController: object, doc: BaseDocument, view: BaseView): void {
  config.name = view.name ?? view.type
  config.setOrder?.(view.order ?? Object.keys(doc.properties ?? {}))
  config.setSort?.(view.sort ?? [])
  const displayNames: Record<string, string> = {}
  for (const [key, prop] of Object.entries(doc.properties ?? {})) {
    if (prop?.displayName) displayNames[key] = prop.displayName
  }
  config._displayNames = displayNames
  if (typeof config.setViewData === 'function') {
    const forward: Record<string, unknown> = { ...(view._unknown ?? {}) }
    if (view.limit !== undefined) forward['limit'] = view.limit
    if (view.image !== undefined) forward['image'] = view.image
    if (view.imageFit !== undefined) forward['imageFit'] = view.imageFit
    if (view.imageAspectRatio !== undefined) forward['imageAspectRatio'] = view.imageAspectRatio
    if (view.cardSize !== undefined) forward['cardSize'] = view.cardSize
    if (view.columnWidth !== undefined) forward['columnWidth'] = view.columnWidth
    for (const [key, value] of Object.entries(forward)) config.setViewData(key, value)
  }
  // Obsidian's controller exposes the parsed base as `query` (its `views` with `name`/`groupBy`/…)
  // plus the active `viewName`. TaskNotes' Kanban reads the grouping from there, not from `config`,
  // and otherwise shows "requires a Group by property" despite a configured grouping.
  const viewName = view.name ?? view.type
  const qc = queryController as { query?: unknown; viewName?: string }
  qc.query = { ...doc, views: (doc.views ?? []).map((v) => (v === view ? { ...v, name: viewName } : v)) }
  qc.viewName = viewName
}

/**
 * Mounts the plugin view for the active view type. Rendering is imperative
 * (the plugin owns its DOM); React only provides the scoped container and
 * manages the mount/unmount lifecycle. The view is mounted once per view type
 * and name; a changed `.base` reaches the mounted view through
 * `BasesQueryController.update`, so the plugin keeps its state.
 */
export function BasesPluginViewHost({
  apiClient, vaultId, doc, view, hostPath, onAddItem, onSetOption, onTruncated, onError,
}: BasesPluginViewHostProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  // Kept in refs: the mount effect below must not re-run (and remount the plugin view) when a
  // callback is rebuilt or the document changes.
  const addItemRef = useRef(onAddItem)
  const setOptionRef = useRef(onSetOption)
  const truncatedRef = useRef(onTruncated)
  const errorRef = useRef(onError)
  const docRef = useRef(doc)
  const viewRef = useRef(view)
  useEffect(() => {
    addItemRef.current = onAddItem
    setOptionRef.current = onSetOption
    truncatedRef.current = onTruncated
    errorRef.current = onError
  }, [onAddItem, onSetOption, onTruncated, onError])
  const liveRef = useRef<{ controller: BasesQueryController | null; config: HostViewConfig; queryController: object } | null>(null)

  const viewType = view.type
  const viewName = view.name

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    const reportError = (message: string) => errorRef.current(message)

    const owned = getBasesViewRegistrationWithOwner(viewType)
    if (!owned) {
      reportError(translateNow('basesUi.noPluginView', { type: viewType }))
      return
    }
    const { registration, pluginId } = owned
    let disposed = false
    container.setAttribute('data-plugin-id', pluginId)
    container.textContent = ''

    let mounted: MountedPluginView | null = null
    let controller: BasesQueryController | null = null

    try {
      // Build the opaque QueryController the factory expects (the global base
      // class), tagging it with the shared app shim so controller.app works.
      const QueryControllerCtor = window.obsidian?.['QueryController'] as unknown as (new (app: unknown) => { app: unknown; config?: unknown }) | undefined
      const app = (window as unknown as { app?: unknown }).app
      const queryController = QueryControllerCtor ? new QueryControllerCtor(app) : { app }

      const ConfigCtor = window.obsidian?.['BasesViewConfig'] as unknown as (new () => HostViewConfig) | undefined
      const config: HostViewConfig = ConfigCtor ? new ConfigCtor() : { name: viewName ?? 'Base' }
      applyViewToConfig(config, queryController, docRef.current, viewRef.current)
      // `config.set()` writes into the `.base` file (when the host is not read-only).
      if (setOptionRef.current) config._onSet = (key, value) => setOptionRef.current?.(key, value)
      ;(queryController as { config?: unknown }).config = config
      liveRef.current = { controller: null, config, queryController }
      // Backs `BasesView.createFileForView()`.
      ;(queryController as { _createFile?: unknown })._createFile = async (
        baseFileName?: string,
        processor?: (frontmatter: Record<string, unknown>, file: unknown) => void,
      ): Promise<void> => {
        const path = await addItemRef.current?.({}, undefined, baseFileName)
        if (!path || !processor) return
        const shim = app as {
          vault?: { getAbstractFileByPath?(p: string): unknown }
          fileManager?: { processFrontMatter?(f: unknown, fn: (fm: Record<string, unknown>) => void): Promise<void> }
        } | undefined
        const file = shim?.vault?.getAbstractFileByPath?.(path)
        if (!file || !shim?.fileManager?.processFrontMatter) {
          warnOnce('bases-create-file-processor', 'BasesView.createFileForView: the new note is not in the vault cache yet, so the frontmatter processor was skipped')
          return
        }
        await shim.fileManager.processFrontMatter(file, (fm) => processor(fm, file))
      }

      // Instantiate the plugin view inside the plugin's execution context so
      // any DOM it builds is tagged for CSS scoping.
      mounted = withPluginContext(pluginId, () =>
        registration.factory(queryController, container) as MountedPluginView
      )
      if (!mounted) { reportError(translateNow('basesUi.pluginViewCreateFailed')); return }
      mounted.config = config

      // Drive the Component lifecycle. A plugin's `onload()` is often async (the
      // Maps view creates its map after an await), and its `onDataUpdated()` needs
      // that work done, so the first query waits for the returned promise.
      let loaded: Promise<unknown> = Promise.resolve()
      withPluginContext(pluginId, () => {
        if (typeof mounted?.__markLoadedByHost === 'function' && typeof mounted.onload === 'function') {
          mounted.__markLoadedByHost()
          const result = mounted.onload()
          if (result && typeof (result as Promise<unknown>).then === 'function') loaded = result as Promise<unknown>
        } else if (typeof mounted?.load === 'function') mounted.load()
        else mounted?.onload?.()
      })

      // Attach the data controller; its first query drives onDataUpdated().
      const target = mounted
      void loaded.then(undefined, (err: unknown) => {
        errorOnce(`bases-plugin-view-onload:${viewType}`, `Bases plugin view "${viewType}" onload() rejected:`, err)
      }).then(() => {
        if (disposed) return
        controller = new BasesQueryController({
          apiClient, vaultId, doc: docRef.current, view: viewRef.current, hostPath, target,
          onError: reportError,
          onTruncated: (truncated) => truncatedRef.current?.(truncated),
        })
        if (liveRef.current) liveRef.current.controller = controller
        void controller.start()
      })
    } catch (err) {
      // The banner carries only the message; the stack is what tells which plugin line threw.
      errorOnce(`bases-plugin-view:${viewType}`, `Bases plugin view "${viewType}" failed to start:`, err)
      reportError(err instanceof Error ? err.message : translateNow('basesUi.pluginViewFailed'))
    }

    return () => {
      disposed = true
      liveRef.current = null
      controller?.stop()
      try {
        withPluginContext(pluginId, () => {
          if (typeof mounted?.unload === 'function') mounted.unload()
          else mounted?.onunload?.()
        })
      } catch (err) {
        // A failing plugin teardown must not break the unmount, but it is not hidden.
        warnFailure('bases', err, `plugin "${pluginId}" did not unload cleanly`)
      }
      container.textContent = ''
      container.removeAttribute('data-plugin-id')
    }
  }, [apiClient, vaultId, viewType, viewName, hostPath])

  // A changed `.base` (edit, toolbar, `config.set`) updates the mounted view in place.
  useEffect(() => {
    if (docRef.current === doc && viewRef.current === view) return
    docRef.current = doc
    viewRef.current = view
    const live = liveRef.current
    if (!live) return
    applyViewToConfig(live.config, live.queryController, doc, view)
    live.controller?.update(doc, view)
  }, [doc, view])

  return <div ref={containerRef} className="bases-view__plugin-container" />
}
