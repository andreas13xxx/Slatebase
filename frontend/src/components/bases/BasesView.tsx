/**
 * BasesView — container for a `.base` file opened in a tab.
 *
 * Parses the base source, runs the backend query, renders the active view (table, gallery,
 * Kanban, list, or a plugin-registered view; the raw source in `source` mode), and keeps the
 * row set live by re-querying (debounced) on `vault:change`. Property-cell edits and Kanban
 * moves are written back into the target note's frontmatter; view edits (sort, toolbar,
 * a plugin's `config.set`) into the `.base` file.
 *
 * This component owns no vault state beyond its own fetched rows — it reads the
 * live metadata index on every query, so a deleted/renamed note never leaves a
 * stale row behind.
 */

import { useTranslation, translateNow } from '../../i18n'
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { IApiClient } from '../../api'
import { parseBase, BUILT_IN_VIEW_TYPES } from '@slatebase/shared-contracts'
import { serializeBase } from '@slatebase/shared-contracts'
import type { BaseDocument, BaseGroupValue, BaseSortClause, BaseView } from '@slatebase/shared-contracts'
import { requestVaultTreeRefresh } from '../../state/vaultTreeRefreshBridge'
import { requestReveal } from '../../state/revealFileBridge'
import { consumePendingBasesView, onBasesViewRequest } from '../../state/basesViewBridge'
import { setActiveBasesController, clearActiveBasesController } from '../../state/activeBasesBridge'
import type { ActiveBasesController } from '../../state/activeBasesBridge'
import { extractErrorMessage } from '../../utils/error'
import { hasBasesViewRegistration, subscribeBasesViewRegistry, getBasesViewRegistryVersion } from '../../plugins/compat/bases-view-registry'
import { ErrorBoundary } from '../ErrorBoundary'
import { BasesTableView } from './BasesTableView'
import { BasesKanbanView } from './BasesKanbanView'
import { BasesListView } from './BasesListView'
import { BasesCardsView } from './BasesCardsView'
import { BasesSourceView } from './BasesSourceView'
import { BasesToolbar } from './BasesToolbar'
import { BasesPluginViewHost } from './BasesPluginViewHost'
import { deriveBaseScopeFolder, buildBlankFrontmatter, resolveNewNotePath } from './base-add-item'
import { addView as addViewToDoc, effectiveColumns, moveItem, setColumnSize, setGroupOrder, setOrder, setViewOption } from './base-edit'
import { FOLDER_GROUP_PROPERTY, folderMoveTarget } from './base-folder-move'
import { filterRowsByText } from './base-row-search'
import { typedLike } from './base-cell-type'
import { BasesViewPicker } from './BasesViewPicker'
import { useBaseQuery } from './use-base-query'
import { useFrontmatterWriter } from './use-frontmatter-writer'
import { useBaseExport } from './use-base-export'
import './BasesView.css'


export interface BasesViewProps {
  apiClient: IApiClient
  vaultId: string
  /** Raw `.base` file content. */
  source: string
  /** Vault-relative path of this `.base` file — what `this` refers to when a base is opened on its own. */
  hostPath?: string
  /** Whether the user may edit (write access). */
  readOnly: boolean
  /** Open a note by its vault-relative path. */
  onOpenNote: (path: string) => void
  /** Persist new `.base` file content (sort change, raw-source apply). */
  onSaveSource: (yaml: string) => void
  /**
   * Called after a note was moved to another folder from inside the view (a Kanban card dragged
   * between `file.folder` columns), so the host can update open tabs, favorites and shares.
   */
  onNoteMoved?: (oldPath: string, newPath: string) => void
  /**
   * `view` (default) renders the base; `source` shows its YAML. Owned by the host (the tab's mode,
   * switched from the breadcrumb), not by the view itself.
   */
  mode?: 'view' | 'source'
  /** Asks the host to leave source mode (after picking a view or running a `bases:*` command). */
  onShowView?: () => void
}

export const BasesView = memo(function BasesView({
  apiClient, vaultId, source, hostPath, readOnly, onOpenNote, onSaveSource, onNoteMoved, mode = 'view', onShowView,
}: BasesViewProps) {
  const { t } = useTranslation()
  // Leaving source mode goes through a ref: the host passes a fresh callback every render, and the
  // `bases:*` controller effect below must not re-register on each of them.
  const showViewRef = useRef(onShowView)
  useEffect(() => { showViewRef.current = onShowView }, [onShowView])
  const modeRef = useRef(mode)
  useEffect(() => { modeRef.current = mode }, [mode])
  const showView = useCallback(() => { if (modeRef.current === 'source') showViewRef.current?.() }, [])
  const [selectedViewIndex, setSelectedViewIndex] = useState(0)
  // The "Change view" chooser (opened by the `bases:change-view` command).
  const [pickerOpen, setPickerOpen] = useState(false)
  // A plugin asked for a named view (`setViewState({ type: 'bases', state: { viewName } })`): taken from
  // the bridge when the view mounts, followed while it stays open. Resolved against the parsed views below.
  const [requestedViewName, setRequestedViewName] = useState<string | null>(() => (hostPath ? consumePendingBasesView(hostPath) : null))
  useEffect(() => {
    if (!hostPath) return undefined
    return onBasesViewRequest(hostPath, setRequestedViewName)
  }, [hostPath])
  const [searchQuery, setSearchQuery] = useState('')
  // A failed user action (create an entry, move a card to another folder): shown next to the board,
  // not as a query failure, so it neither hides the truncation/limit notices nor outlives the next action.
  const [actionError, setActionError] = useState<string | null>(null)
  const [pluginViewError, setPluginViewError] = useState<string | null>(null)

  // Parse the base source. A parse failure keeps the raw source reachable.
  const parseResult = useMemo(() => parseBase(source), [source])
  const doc: BaseDocument | null = parseResult.success ? parseResult.document : null
  const views = doc?.views ?? []
  useEffect(() => {
    if (requestedViewName === null || !doc) return
    const index = views.findIndex((view) => view.name === requestedViewName)
    // An unknown name keeps the current view: the request is consumed either way.
    if (index >= 0) setSelectedViewIndex(index)
    setRequestedViewName(null)
  }, [requestedViewName, doc, views])
  const safeIndex = selectedViewIndex < views.length ? selectedViewIndex : 0
  const activeView: BaseView | undefined = views[safeIndex]

  // A view whose `type` a plugin registered renders via the plugin host; the
  // built-in types render in-app. An errored plugin view falls back to the
  // built-in table. `map` is deliberately NOT built-in: it is left entirely to
  // a plugin (Obsidian's Maps plugin registers `registerBasesView("map", …)`),
  // so a `type: map` view mounts the plugin's map when one is installed and
  // otherwise falls back to the table.
  // The plugin view registry fills asynchronously as plugins load, so subscribe
  // to its version: without this a `type: map` view opened before the Maps
  // plugin registered stays on the table fallback, since the memo below would
  // never re-read hasBasesViewRegistration (the install tab gets no vault:change).
  const registryVersion = useSyncExternalStore(subscribeBasesViewRegistry, getBasesViewRegistryVersion)
  const isPluginView = useMemo(
    () => !!activeView && !BUILT_IN_VIEW_TYPES.has(activeView.type) && hasBasesViewRegistration(activeView.type) && !pluginViewError,
    [activeView, pluginViewError, registryVersion],
  )
  // Both board layouts share BasesKanbanView, differing only in orientation:
  // `kanban` groups into horizontal columns, a grouped `cards` view stacks the
  // groups as vertical rows (each a card grid). An ungrouped `cards` view is
  // the plain Obsidian image-card grid (BasesCardsView).
  const isKanbanView = !!activeView && !isPluginView && activeView.type === 'kanban'
  const isGroupedCardsView = !!activeView && !isPluginView && activeView.type === 'cards' && !!activeView.groupBy
  const isCardsView = !!activeView && activeView.type === 'cards' && !activeView.groupBy && !isPluginView
  const isListView = !!activeView && activeView.type === 'list' && !isPluginView
  // A non-built-in view type whose plugin has not (yet) registered. The plugin
  // system loads after FCP, so on first open the registration can arrive a beat
  // late — showing the "no plugin" banner + table fallback immediately would
  // flash them for ~a frame before the plugin view takes over. Hold a short
  // grace window per non-built-in type: during it we render a quiet
  // placeholder instead of the fallback, and only once it elapses (plugin still
  // absent) do we commit to the banner + table. A built-in type never waits.
  const isNonBuiltInType = !!activeView && !BUILT_IN_VIEW_TYPES.has(activeView.type)
  const pluginRegistered = !!activeView && hasBasesViewRegistration(activeView.type)
  const [pluginGraceElapsed, setPluginGraceElapsed] = useState(false)
  useEffect(() => {
    if (!isNonBuiltInType || pluginRegistered) return
    setPluginGraceElapsed(false)
    const t = setTimeout(() => setPluginGraceElapsed(true), 1000)
    return () => clearTimeout(t)
    // Re-arm when the active view's type changes or a registration arrives.
  }, [isNonBuiltInType, pluginRegistered, activeView?.type, registryVersion])
  // Still waiting on a possible plugin registration — suppress the fallback.
  const isPluginPending = isNonBuiltInType && !pluginRegistered && !pluginViewError && !pluginGraceElapsed
  // Confirmed: a non-built-in type with no plugin and the grace window elapsed.
  const isUnknownViewType = isNonBuiltInType && !pluginRegistered && pluginGraceElapsed

  // The built-in views own the row fetch; a plugin view fetches via its own QueryController.
  const tableIsActive = mode === 'view' && !isPluginView
  const {
    rows, thisRow, truncated, setTruncated, filterErrors, observedProperties, totalMatches, queryError, loading, runQueryRef,
  } = useBaseQuery({ apiClient, vaultId, doc, view: activeView, hostPath, active: tableIsActive })

  // Quick-search narrows the rendered rows (file name + visible values). The rows arrive sorted,
  // a formula-column sort included (`filterRows`); an empty query passes everything through.
  const searchColumns = useMemo(() => (doc && activeView ? effectiveColumns(doc, activeView) : undefined), [doc, activeView])
  const displayRows = useMemo(
    () => filterRowsByText(rows, searchQuery, searchColumns),
    [rows, searchQuery, searchColumns],
  )

  // Reset a plugin-view error when the user switches to a different view
  // (but not on the initial mount, where the host may legitimately raise one).
  const prevIndexRef = useRef(safeIndex)
  useEffect(() => {
    if (prevIndexRef.current !== safeIndex) {
      prevIndexRef.current = safeIndex
      setPluginViewError(null)
    }
  }, [safeIndex])

  const writeFrontmatter = useFrontmatterWriter(apiClient, vaultId, setActionError)

  // Commit a property-cell edit into the target note's frontmatter.
  const handleCommitCell = useCallback((path: string, property: string, values: string[]) => {
    void writeFrontmatter(path, (fm) => {
      const original = fm[property]
      if (values.length === 0) fm[property] = undefined
      else if (values.length === 1 && !Array.isArray(original)) fm[property] = typedLike(original, values[0]!)
      else fm[property] = values.map((v, i) => typedLike(Array.isArray(original) ? original[i] ?? original[0] : original, v))
    }, translateNow('basesUi.cellSaveFailed'))
  }, [writeFrontmatter])

  const onNoteMovedRef = useRef(onNoteMoved)
  useEffect(() => { onNoteMovedRef.current = onNoteMoved }, [onNoteMoved])

  // Move a Kanban card to another column: write the grouping property of the
  // dragged note's frontmatter to the target column's value ('' clears it).
  const handleMoveCard = useCallback((path: string, property: string, newValue: string) => {
    if (property === FOLDER_GROUP_PROPERTY) {
      // Columns are folders: move the note itself (links are updated by the vault move).
      const target = folderMoveTarget(path, newValue)
      if (target === null) return
      setActionError(null)
      void apiClient.moveContent(vaultId, path, target).then(() => {
        // The backend's vault:change excludes the user who made the change, so refresh by hand
        // (rows + File Explorer tree) and let the host re-point tabs, favorites and shares.
        onNoteMovedRef.current?.(path, target)
        void runQueryRef.current()
        requestVaultTreeRefresh(vaultId)
      }).catch((err: unknown) => {
        setActionError(extractErrorMessage(err, translateNow('basesUi.cardMoveFailed')))
      })
      return
    }
    void writeFrontmatter(path, (fm) => {
      if (newValue === '') fm[property] = undefined
      else fm[property] = typedLike(fm[property], newValue)
    }, translateNow('basesUi.cardMoveFailed'))
  }, [writeFrontmatter, apiClient, vaultId])

  // Toolbar edits (views, sort, group, filter, properties) are functions applied
  // to the latest document we asked to save, so two quick edits compose instead of
  // the second overwriting the first while the file round-trip is still in flight.
  const pendingDocRef = useRef<BaseDocument | null>(null)
  useEffect(() => { pendingDocRef.current = null }, [source])
  const handleDocChange = useCallback((update: (d: BaseDocument) => BaseDocument) => {
    if (readOnly || !doc) return
    const next = update(pendingDocRef.current ?? doc)
    pendingDocRef.current = next
    onSaveSource(serializeBase(next))
  }, [readOnly, doc, onSaveSource])

  // Write a sort change back into the selected view in the `.base` file (same edit path as the toolbar).
  const handleSortChange = useCallback((sort: BaseSortClause[]) => {
    handleDocChange((d) => ({ ...d, views: d.views.map((v, i) => (i === safeIndex ? { ...v, sort } : v)) }))
  }, [handleDocChange, safeIndex])

  // `config.set(key, value)` of a plugin view: stored in the active view of the `.base` file.
  const handlePluginSetOption = useCallback((key: string, value: unknown) => {
    handleDocChange((d) => setViewOption(d, safeIndex, key, value))
  }, [handleDocChange, safeIndex])

  // Expose this base to the `bases:*` core commands (single-active-instance,
  // same as activeCanvasBridge).
  const rootRef = useRef<HTMLDivElement>(null)

  // Create a new note scoped to this base and open it. Shared by the
  // `bases:add-item` core command (via the controller below), the toolbar's
  // "Neuer Eintrag" button and each Kanban column's "+" button, so they cannot
  // drift. `overrides` pre-fills specific frontmatter keys (the Kanban column's
  // groupBy value) so the note lands in the right column.
  const addItem = useCallback(async (overrides: Record<string, string> = {}, folderOverride?: string, baseNameOverride?: string): Promise<string | null> => {
    if (!doc) return null
    const view = doc.views[safeIndex]
    setActionError(null)
    const folder = folderOverride ?? deriveBaseScopeFolder(doc, view)
    const columns = (view?.order ?? Object.keys(doc.properties ?? {})).filter(
      (c) => !c.startsWith('file.') && !c.startsWith('formula.') && !(doc.formulas && c in doc.formulas),
    )
    const frontmatter = buildBlankFrontmatter(columns, doc, view, overrides)
    const baseName = baseNameOverride?.replace(/[\\/]/g, '-').trim() || translateNow('basesUi.untitled')
    try {
      // Resolve a non-colliding file name under the target folder. The tree can be stale (another
      // user or tab created the same name meanwhile), so the write is create-only: on CONFLICT the
      // name is resolved again instead of overwriting the other note.
      let path = ''
      for (let attempt = 0; ; attempt++) {
        path = await resolveNewNotePath(apiClient, vaultId, folder, baseName)
        try {
          await apiClient.saveFile(vaultId, path, frontmatter, undefined, { createOnly: true })
          break
        } catch (err) {
          if ((err as { code?: string }).code !== 'CONFLICT' || attempt >= 2) throw err
          requestVaultTreeRefresh(vaultId)
        }
      }
      // The backend's vault:change excludes the user who triggered the write,
      // so our own SSE live-refresh never fires for a note we just created —
      // re-query directly so the new row shows up, and refresh the File
      // Explorer tree + reveal the new note there (the explorer has its own
      // `vaultTrees` cache that our query does not touch).
      void runQueryRef.current()
      requestVaultTreeRefresh(vaultId)
      requestReveal(path, 'file', vaultId)
      onOpenNote(path)
      return path
    } catch (err) {
      // Surface the failure (permissions, quota, network) instead of doing nothing on click.
      setActionError(extractErrorMessage(err, translateNow('basesUi.itemCreateFailed')))
      return null
    }
  }, [doc, safeIndex, apiClient, vaultId, onOpenNote])

  // Fire-and-forget wrapper for the toolbar button (which wants `() => void`).
  const handleAddItem = useCallback(() => { void addItem() }, [addItem])

  // Per-column add in the Kanban view: pre-fill the grouping property with the
  // column's value so the new card appears in that column ('' clears it).
  const handleAddCardInColumn = useCallback((property: string, value: string) => {
    // Folder columns: the column's value is the folder to create the note in.
    if (property === FOLDER_GROUP_PROPERTY) { void addItem({}, value); return }
    void addItem(value === '' ? {} : { [property]: value })
  }, [addItem])

  // Persist a drag-reorder of the Kanban columns into the view's `groupOrder`.
  const handleReorderColumns = useCallback((groupOrder: BaseGroupValue[]) => {
    handleDocChange((d) => setGroupOrder(d, safeIndex, groupOrder))
  }, [handleDocChange, safeIndex])

  // Persist a new column width (`undefined` resets it) and a header drag-reorder into the view.
  const handleColumnResize = useCallback((column: string, width: number | undefined) => {
    handleDocChange((d) => setColumnSize(d, safeIndex, column, width))
  }, [handleDocChange, safeIndex])
  const handleReorderTableColumns = useCallback((from: number, to: number) => {
    handleDocChange((d) => setOrder(d, safeIndex, moveItem(effectiveColumns(d, d.views[safeIndex]), from, to)))
  }, [handleDocChange, safeIndex])

  // Copy / export what the view shows, shared by the `bases:*` commands and the Results panel.
  const { copyTable, exportCsv, handleCopyTable, handleExportCsv } = useBaseExport({ doc, view: activeView, displayRows, thisRow, hostPath, truncated })

  useEffect(() => {
    const controller: ActiveBasesController = {
      pickView: () => {
        if (views.length < 2) return false
        setPickerOpen(true)
        return true
      },
      addView: () => {
        if (!doc || readOnly) return false
        // Through the shared edit path, so it composes with a toolbar edit still in flight.
        handleDocChange((d) => addViewToDoc(d, 'table', translateNow('basesUi.newViewName')))
        setSelectedViewIndex(doc.views.length)
        showView()
        return true
      },
      copyTable,
      exportCsv,
      addItem,
    }
    setActiveBasesController(controller)
    return () => clearActiveBasesController(controller)
  }, [views.length, safeIndex, doc, readOnly, onSaveSource, showView, addItem, copyTable, exportCsv])

  // Stable callback for the plugin host to report a render/query failure.
  const handlePluginViewError = useCallback((message: string) => {
    setPluginViewError(message)
  }, [])

  if (!doc) {
    return (
      <div className="bases-view bases-view--error">
        <div className="bases-view__error" role="alert">
          Diese .base-Datei konnte nicht gelesen werden: {parseResult.success ? '' : parseResult.errors[0]?.message}
        </div>
        <BasesSourceView source={source} readOnly={readOnly} onApplySource={onSaveSource} />
      </div>
    )
  }

  return (
    <div className="bases-view" ref={rootRef}>
      {pickerOpen && (
        <BasesViewPicker
          views={views}
          activeIndex={safeIndex}
          onSelect={(i) => { setSelectedViewIndex(i); setPickerOpen(false); showView() }}
          onClose={() => setPickerOpen(false)}
        />
      )}
      <BasesToolbar
        doc={doc}
        rows={rows}
        observedProperties={observedProperties}
        activeIndex={safeIndex}
        readOnly={readOnly}
        mode={mode}
        onSelectView={(i) => { setSelectedViewIndex(i); showView() }}
        onChange={handleDocChange}
        onAddItem={handleAddItem}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onCopyTable={handleCopyTable}
        onExportCsv={handleExportCsv}
      />

      {queryError && <div className="bases-view__error" role="alert">{queryError}</div>}
      {actionError && (
        <div className="bases-view__error" role="alert">
          {actionError}
          <button type="button" className="bases-view__error-dismiss" onClick={() => setActionError(null)}>{t('basesUi.close')}</button>
        </div>
      )}
      {truncated && !queryError && (
        <div className="bases-view__warning" role="status" aria-live="polite">
          {t('basesUi.truncatedHint')}
        </div>
      )}
      {!queryError && filterErrors.length > 0 && (
        <div className="bases-view__error" role="alert">
          {filterErrors.map((e) => (
            <div key={e.filter}>{t('basesUi.filterError', { filter: e.filter, message: e.message })}</div>
          ))}
        </div>
      )}
      {!queryError && activeView?.limit !== undefined && totalMatches > rows.length && (
        <div className="bases-view__hint" role="status" aria-live="polite">
          {t('basesUi.limitHint', { shown: String(rows.length), total: String(totalMatches) })}
        </div>
      )}
      {pluginViewError && (
        <div className="bases-view__error" role="alert">
          {t('basesUi.pluginViewFallback', { error: pluginViewError })}
        </div>
      )}
      {isUnknownViewType && !pluginViewError && activeView && (
        <div className="bases-view__warning" role="status" aria-live="polite">
          {t('basesUi.noPluginForType', { type: activeView.type })}
        </div>
      )}
      {mode === 'view' && isPluginPending && (
        <div className="bases-view__loading" role="status" aria-live="polite">{t('basesUi.viewLoading')}</div>
      )}
      {loading && tableIsActive && !isPluginPending && <div className="bases-view__loading" role="status" aria-live="polite">{t('basesUi.loadingShort')}</div>}

      {mode === 'view' && isPluginView && activeView && (
        <ErrorBoundary
          onError={(err) => setPluginViewError(err.message)}
          fallback={<div className="bases-view__error" role="alert">{t('basesUi.pluginViewCrashed')}</div>}
        >
          <BasesPluginViewHost
            apiClient={apiClient}
            vaultId={vaultId}
            doc={doc}
            view={activeView}
            hostPath={hostPath}
            onAddItem={addItem}
            {...(readOnly ? {} : { onSetOption: handlePluginSetOption })}
            onTruncated={setTruncated}
            onError={handlePluginViewError}
          />
        </ErrorBoundary>
      )}

      {mode === 'view' && !isPluginView && (isKanbanView || isGroupedCardsView) && activeView && (
        <BasesKanbanView
          doc={doc}
          view={activeView}
          rows={displayRows}
          layout={isKanbanView ? 'columns' : 'rows'}
          thisRow={thisRow}
          vaultId={vaultId}
          onOpenNote={onOpenNote}
          onMoveCard={readOnly ? undefined : handleMoveCard}
          onAddCard={readOnly ? undefined : handleAddCardInColumn}
          onReorderColumns={readOnly ? undefined : handleReorderColumns}
        />
      )}

      {mode === 'view' && !isPluginView && isCardsView && activeView && (
        <BasesCardsView
          doc={doc}
          view={activeView}
          rows={displayRows}
          vaultId={vaultId}
          readOnly={readOnly}
          thisRow={thisRow}
          onOpenNote={onOpenNote}
        />
      )}

      {mode === 'view' && !isPluginView && isListView && activeView && (
        <BasesListView
          doc={doc}
          view={activeView}
          rows={displayRows}
          vaultId={vaultId}
          thisRow={thisRow}
          onOpenNote={onOpenNote}
        />
      )}

      {mode === 'view' && !isPluginView && !isPluginPending && !isKanbanView && !isGroupedCardsView && !isCardsView && !isListView && activeView && (
        <BasesTableView
          doc={doc}
          view={activeView}
          rows={displayRows}
          vaultId={vaultId}
          thisRow={thisRow}
          onOpenNote={onOpenNote}
          readOnly={readOnly}
          {...(readOnly ? {} : { onCommitCell: handleCommitCell, onSortChange: handleSortChange, onColumnResize: handleColumnResize, onReorderColumns: handleReorderTableColumns })}
        />
      )}

      {mode === 'source' && (
        <BasesSourceView source={source} readOnly={readOnly} onApplySource={onSaveSource} />
      )}
    </div>
  )
})
