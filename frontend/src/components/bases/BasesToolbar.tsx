/**
 * BasesToolbar — the control bar above a base, in one row like Obsidian's Bases toolbar: the
 * view menu (switch, add, rename, duplicate, reorder, delete), Results (match count, limit,
 * copy, CSV), Sort, Group, Filter, Properties (columns, display names, summaries, formulas),
 * Display options per view type, quick search and "new item". The view/source switch lives
 * in the breadcrumb.
 *
 * Every edit is a pure `base-edit` operation producing a new `BaseDocument`,
 * handed to `onChange`, which serializes it back into the `.base` file.
 * With `readOnly` the panels still open but every control is disabled.
 */

import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, Rows3, SlidersHorizontal, Filter, Columns3, Plus, Search, X, ListFilter } from 'lucide-react'
import { type BaseDocument, type BaseRow } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { BasesViewOptionsDialog } from './BasesViewOptionsDialog'
import { availableColumns } from './base-edit'
import type { BasesMode, DocUpdate, PanelProps } from './base-toolbar-types'
import { useViewTypeIds, viewTypeLabel } from './base-view-types'
import { countConditions } from './base-filter-tree'
import { Popover } from './BasesToolbarPopover'
import { ViewMenu } from './BasesViewMenu'
import { SortPanel } from './BasesSortPanel'
import { GroupPanel } from './BasesGroupPanel'
import { DisplayPanel } from './BasesDisplayPanel'
import { PropertiesPanel } from './BasesPropertiesPanel'
import { FilterPanel } from './BasesFilterPanel'
import { ResultsPanel } from './BasesResultsPanel'

export type { BasesMode, DocUpdate }

export interface BasesToolbarProps {
  doc: BaseDocument
  rows: BaseRow[]
  /**
   * Every frontmatter property key across the base's matched notes (from the
   * query result). Offered as pickable columns so the toolbar lists the base's
   * own properties — Obsidian's behaviour — not only the requested columns.
   */
  observedProperties?: string[]
  activeIndex: number
  readOnly: boolean
  /** Owned by the host (the breadcrumb switches it); the panels only show in `view`. */
  mode: BasesMode
  onSelectView: (index: number) => void
  /**
   * Apply an edit to the LATEST document and persist it. Edits are functions, not
   * finished documents, so two quick changes (e.g. a filter value committed on blur,
   * then a click on "+ Bedingung") compose instead of the second overwriting the first.
   */
  onChange: (update: DocUpdate) => void
  /**
   * Create a new note scoped to this base and open it (the `bases:add-item` path).
   * Absent / disabled when the base is read-only; the button then does not render.
   */
  onAddItem?: () => void
  /** Current quick-search text (filters the rendered rows client-side). */
  searchQuery: string
  /** Change the quick-search text. */
  onSearchQueryChange: (query: string) => void
  /** Copy the shown table to the clipboard (offered in the Results panel of a table view). */
  onCopyTable?: () => void
  /** Download the shown table as CSV (offered in the Results panel of a table view). */
  onExportCsv?: () => void
}


// ─── Toolbar ────────────────────────────────────────────────────────────────

export const BasesToolbar = memo(function BasesToolbar({
  doc, rows, observedProperties, activeIndex, readOnly, mode, onSelectView, onChange, onAddItem, searchQuery, onSearchQueryChange, onCopyTable, onExportCsv,
}: BasesToolbarProps) {
  const { t } = useTranslation()
  const view = doc.views[activeIndex]
  // Scans every row's keys (up to 5000 rows): only when the inputs change, not per render.
  const columns = useMemo(() => availableColumns(doc, rows, view, observedProperties), [doc, rows, view, observedProperties])
  const handleChange = useCallback((update: DocUpdate) => { if (!readOnly) onChange(update) }, [readOnly, onChange])
  const panelProps: PanelProps = { doc, index: activeIndex, columns, rows, disabled: readOnly, onChange: handleChange }
  const filterCount = countConditions(view?.filters) + countConditions(doc.filters)
  const viewTypeIds = useViewTypeIds()
  // The settings window of one view; held here, not in the view menu popover, which closes on outside clicks.
  const [configIndex, setConfigIndex] = useState<number | null>(null)
  const configView = configIndex !== null ? doc.views[configIndex] : undefined
  const dialogTypeOptions = useMemo(() => {
    const ids = configView && !viewTypeIds.includes(configView.type) ? [...viewTypeIds, configView.type] : viewTypeIds
    return ids.map((id) => ({ id, label: viewTypeLabel(id) }))
  }, [viewTypeIds, configView])
  // Quick search is open whenever it has text, or the user toggled it open.
  const [searchOpen, setSearchOpen] = useState(false)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const showSearch = searchOpen || searchQuery !== ''
  // Side effects stay out of the state updater (React may run an updater twice).
  const toggleSearch = useCallback(() => {
    const next = !showSearch
    setSearchOpen(next)
    if (next) requestAnimationFrame(() => searchInputRef.current?.focus())
    else onSearchQueryChange('')
  }, [showSearch, onSearchQueryChange])

  return (
    <div className="bases-view__toolbar-wrap">
      <div className="bases-view__toolbar" role="toolbar" aria-label={t('basesToolbar.toolbarLabel')}>
        <div className="bases-tb__group-left">
          <ViewMenu doc={doc} activeIndex={activeIndex} disabled={readOnly} onSelectView={onSelectView} onChange={handleChange} onConfigureView={setConfigIndex} />
          {configView && configIndex !== null && (
            <BasesViewOptionsDialog
              key={`${configIndex}-${configView.type}`}
              doc={doc}
              index={configIndex}
              columns={columns}
              typeOptions={dialogTypeOptions}
              disabled={readOnly}
              onChange={handleChange}
              onClose={() => setConfigIndex(null)}
            />
          )}
          {mode === 'view' && !readOnly && onAddItem && (
            <button type="button" className="bases-tb__btn bases-tb__btn--primary" title={t('basesToolbar.newItemTitle')} onClick={onAddItem}>
              <Plus aria-hidden="true" className="bases-tb__btn-icon" />
              {t('basesToolbar.newItem')}
            </button>
          )}
        </div>
        {mode === 'view' && view && (
          <div className="bases-tb__group-right">
            <button
              type="button"
              className={showSearch ? 'bases-tb__btn bases-tb__btn--active' : 'bases-tb__btn'}
              title={t('basesToolbar.search')}
              aria-label={t('basesToolbar.search')}
              aria-pressed={showSearch}
              onClick={toggleSearch}
            >
              <Search aria-hidden="true" className="bases-tb__btn-icon" />
              {t('basesToolbar.search')}
            </button>
            {/* Like Obsidian, the button names how many results the view shows. */}
            <Popover label={<><ListFilter aria-hidden="true" className="bases-tb__btn-icon" />{rows.length === 1 ? t('basesToolbar.resultsCountOne') : t('basesToolbar.resultsCount', { count: String(rows.length) })}</>} title={t('basesToolbar.results')} badge={view.limit !== undefined ? 1 : 0}>
              <ResultsPanel
                doc={doc}
                index={activeIndex}
                disabled={readOnly}
                onChange={handleChange}
                onCopyTable={onCopyTable}
                onExportCsv={onExportCsv}
              />
            </Popover>
            <Popover label={<><ArrowUpDown aria-hidden="true" className="bases-tb__btn-icon" />{t('basesToolbar.sort')}</>} title={t('basesToolbar.sortTitle')} badge={view.sort?.length ?? 0}><SortPanel {...panelProps} /></Popover>
            <Popover label={<><Rows3 aria-hidden="true" className="bases-tb__btn-icon" />{t('basesToolbar.group')}</>} title={t('basesToolbar.groupTitle')} badge={view.groupBy ? 1 : 0}><GroupPanel {...panelProps} /></Popover>
            <Popover label={<><Filter aria-hidden="true" className="bases-tb__btn-icon" />{t('basesToolbar.filter')}</>} title={t('basesToolbar.filterTitle')} badge={filterCount}><FilterPanel {...panelProps} /></Popover>
            {(view.type === 'table' || view.type === 'list' || view.type === 'cards' || view.type === 'kanban') && (
              <Popover label={<><SlidersHorizontal aria-hidden="true" className="bases-tb__btn-icon" />{t('basesToolbar.display')}</>} title={t('basesToolbar.display')}><DisplayPanel {...panelProps} /></Popover>
            )}
            <Popover label={<><Columns3 aria-hidden="true" className="bases-tb__btn-icon" />{t('basesToolbar.properties')}</>} title={t('basesToolbar.properties')}><PropertiesPanel {...panelProps} /></Popover>
          </div>
        )}
      </div>
      {mode === 'view' && view && showSearch && (
        <div className="bases-view__searchbar">
          <Search aria-hidden="true" className="bases-tb__btn-icon" />
          <input
            ref={searchInputRef}
            type="search"
            className="bases-tb__input bases-tb__input--grow"
            aria-label={t('basesToolbar.searchEntries')}
            placeholder={t('basesToolbar.searchEntriesPh')}
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') { onSearchQueryChange(''); setSearchOpen(false) } }}
          />
          <button
            type="button"
            className="bases-tb__icon-btn"
            aria-label={t('basesToolbar.closeSearch')}
            title={t('basesToolbar.closeSearch')}
            onClick={() => { onSearchQueryChange(''); setSearchOpen(false) }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  )
})
