/**
 * BasesKanbanView — renders a base's rows as a Kanban board of cards.
 *
 * The `cards` view type (Obsidian 1.14) groups notes into columns by a chosen
 * property (`view.groupBy`). Each distinct value of that property becomes a
 * column; notes without a value fall into an "Ohne …" column. Columns are
 * collapsible (local UI state), each card links to its note and shows the
 * other configured columns as labelled chips.
 *
 * Cards can be dragged between columns when `onMoveCard` is supplied (write
 * access): dropping a card on another column writes the grouping property back
 * into that note's frontmatter (dropping on the "Ohne …" column clears it).
 * Without `onMoveCard` (read-only, or no grouping property) cards only open
 * their note. Editing other properties stays in the table view and the note.
 */

import { hoverPreviewProps } from '../hoverPreviewTrigger'
import { useTranslation } from '../../i18n'
import { memo, useCallback, useMemo, useState } from 'react'
import type { CSSProperties, DragEvent } from 'react'
import { useLongPress } from '../../hooks/useLongPress'
import { ChevronDown, ChevronRight, Plus, GripVertical } from 'lucide-react'
import type { BaseDocument, BaseGroupValue, BaseRow, BaseView, ComputedSummaries } from '@slatebase/shared-contracts'
import { computeSummaries, formatFormulaValue, rowValueKey } from '@slatebase/shared-contracts'
import { CARD_SIZE, clampTo, columnLabel as baseColumnLabel } from './base-edit'
import { useCardContextMenu } from './base-card-menu'
import { useCardCovers } from './CardCover'
import { FOLDER_GROUP_PROPERTY, ROOT_FOLDER_LABEL } from './base-folder-move'

export interface BasesKanbanViewProps {
  doc: BaseDocument
  view: BaseView
  rows: BaseRow[]
  /**
   * `columns` (Kanban) lays the groups out horizontally as columns; `rows`
   * (grouped cards) stacks them vertically, each group a row of cards.
   * Default `columns`.
   */
  layout?: 'columns' | 'rows'
  /** Vault of the shown notes; enables the card context menu. */
  vaultId?: string
  /** Open a note by its vault-relative path. */
  onOpenNote: (path: string) => void
  /**
   * Move a card to another column by writing the grouping property of the note
   * at `path` to `newValue` ('' clears it, for the ungrouped column). Omitted
   * when the view is read-only — cards are then not draggable.
   */
  onMoveCard?: (path: string, groupByProperty: string, newValue: string) => void
  /**
   * Create a new note in a column: `value` is the column's grouping value ('' for
   * the ungrouped column), pre-filled into the new note's grouping property so it
   * lands there. Omitted when read-only — the per-column "+" is then hidden.
   */
  onAddCard?: (groupByProperty: string, value: string) => void
  /**
   * Persist a drag-reorder of the columns as the view's `groupOrder` (full list,
   * with `null` for the ungrouped column). Omitted when read-only — column
   * headers are then not draggable.
   */
  onReorderColumns?: (groupOrder: BaseGroupValue[]) => void
}

/** Sentinel key for the "no value for the grouping property" column. */
const UNGROUPED = '\u0000ungrouped'

/** First scalar value of a row property, as a display string ('' when absent). */
function firstValue(row: BaseRow, key: string): string {
  if (key === 'file.name') return row.fileName
  const v = row.values[rowValueKey(key)]
  if (Array.isArray(v)) return v.length > 0 ? String(v[0]) : ''
  if (v === undefined || v === null) return ''
  return String(v)
}

interface KanbanColumn {
  /** Grouping value, or the UNGROUPED sentinel. */
  key: string
  /** Column header text. */
  label: string
  rows: BaseRow[]
}

export const BasesKanbanView = memo(function BasesKanbanView({
  doc, view, rows, layout = 'columns', vaultId, onOpenNote, onMoveCard, onAddCard, onReorderColumns,
}: BasesKanbanViewProps) {
  const { t } = useTranslation()
  const { openMenu, menu: cardMenu } = useCardContextMenu(vaultId, onOpenNote, !onMoveCard)
  const longPress = useLongPress({ suppressNativeDrag: true })
  const { coverFor } = useCardCovers(doc, view, vaultId ?? '')
  // A Kanban board takes its column width from `columnWidth` (what Obsidian writes); `cardSize`, which
  // older Slatebase versions wrote there, still counts when `columnWidth` is absent. Grouped cards laid
  // out as rows take the card width from `cardSize`. Unset keeps the stylesheet defaults.
  const configuredSize = layout === 'columns' ? view.columnWidth ?? view.cardSize : view.cardSize
  const boardSize = configuredSize !== undefined ? clampTo(configuredSize, CARD_SIZE.min, CARD_SIZE.max) : undefined
  const boardStyle = boardSize === undefined ? undefined : ({ '--bases-board-size': `${boardSize}px` } as CSSProperties)
  // The grouping property name (the new `groupBy` is an object `{property, direction}`).
  const groupBy = view.groupBy?.property
  // The frontmatter key to write when moving/adding a card: the row-value key
  // (`note.`-prefixed group ids strip to the bare frontmatter key, same as the
  // row values are keyed), so a move/add writes `task_status:`, not
  // `note.task_status:`. Reads already go through `rowValueKey` in `firstValue`.
  const groupByKey = groupBy ? rowValueKey(groupBy) : undefined
  // Chip columns: the view's configured columns minus the grouping property
  // itself (redundant on every card in a column) and the file name (it is the
  // card title). Formula columns are left out — the table view evaluates those.
  const formulaKeys = useMemo(() => new Set(Object.keys(doc.formulas ?? {})), [doc.formulas])
  const chipColumns = useMemo(() => {
    const configured = view.order ?? Object.keys(doc.properties ?? {})
    const groupKey = groupBy ? rowValueKey(groupBy) : undefined
    return configured.filter((c) => rowValueKey(c) !== groupKey && c !== 'file.name' && c !== view.image && !formulaKeys.has(c))
  }, [view.order, view.image, doc.properties, groupBy, formulaKeys])

  const columnLabel = useCallback(
    (col: string): string => baseColumnLabel(doc, col),
    [doc],
  )

  // Overall (whole-board) summaries shown as a header bar. Per-group summaries
  // are a marked follow-up (R3.3) — the table view carries per-column summaries.
  const summaries: ComputedSummaries = useMemo(
    () => computeSummaries(rows, view, doc),
    [rows, view, doc],
  )
  const summaryEntries = useMemo(
    () => Object.entries(summaries).map(([col, s]) => ({ col, ...s })),
    [summaries],
  )

  const columns = useMemo<KanbanColumn[]>(() => {
    if (!groupBy) return []
    const byValue = new Map<string, BaseRow[]>()
    const order: string[] = []
    for (const row of rows) {
      const raw = firstValue(row, groupBy)
      const key = raw === '' ? UNGROUPED : raw
      if (!byValue.has(key)) { byValue.set(key, []); order.push(key) }
      byValue.get(key)!.push(row)
    }
    // Named columns alphabetically, the "ungrouped" column always last.
    order.sort((a, b) => {
      if (a === UNGROUPED) return 1
      if (b === UNGROUPED) return -1
      return a.localeCompare(b)
    })
    const toColumn = (key: string): KanbanColumn => ({
      key,
      label: key === UNGROUPED
        ? (groupBy === FOLDER_GROUP_PROPERTY ? ROOT_FOLDER_LABEL : `Ohne ${columnLabel(groupBy)}`)
        : key,
      rows: byValue.get(key) ?? [],
    })
    // `groupOrder` (Obsidian 1.14.3, also written by a drag-reorder of the
    // columns): the listed groups first, in that order; `null` is the group of
    // notes without a value. Groups present in the data but NOT listed (e.g. a
    // new property value created after the reorder) are appended after, in the
    // default alphabetical order — so a new value never silently drops its rows.
    if (view.groupOrder) {
      const wanted = view.groupOrder.map((g) => (g === null ? UNGROUPED : String(g)))
      const listed = wanted.filter((key, i) => wanted.indexOf(key) === i)
      const listedSet = new Set(listed)
      const rest = order.filter((key) => !listedSet.has(key))
      return [...listed, ...rest].map(toColumn)
    }
    return order.map(toColumn)
  }, [groupBy, rows, columnLabel, view.groupOrder])

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const toggle = useCallback((key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  // ── Drag-between-columns ──────────────────────────────────────────────────
  // Draggable only when a move handler is wired (write access). We track the
  // dragged card's path + its source column, and the column currently hovered,
  // so we can show a drop target and skip a drop onto the source column.
  // Obsidian: grouping by a formula, or by a file property other than `file.folder`, leaves the
  // board read-only (no card or column moves, no notes created from a column) — there is no
  // frontmatter value to write. Only the folder case moves the file itself.
  const groupWritable = !!groupBy && !groupBy.startsWith('formula.') && !formulaKeys.has(groupBy)
    && (!groupBy.startsWith('file.') || groupBy === FOLDER_GROUP_PROPERTY)
  const draggable = !!onMoveCard && groupWritable
  // Only Markdown notes can change columns by their frontmatter; any file can by its folder.
  const cardMovable = (path: string): boolean => draggable && (groupBy === FOLDER_GROUP_PROPERTY || /\.md$/i.test(path))
  const [dragPath, setDragPath] = useState<string | null>(null)
  const [dragFromKey, setDragFromKey] = useState<string | null>(null)
  const [dragOverKey, setDragOverKey] = useState<string | null>(null)

  const handleCardDragStart = useCallback(
    (e: DragEvent, path: string, columnKey: string) => {
      e.dataTransfer.effectAllowed = 'move'
      // A payload is required for Firefox to initiate the drag at all.
      e.dataTransfer.setData('text/plain', path)
      setDragPath(path)
      setDragFromKey(columnKey)
    },
    [],
  )

  const handleDragEnd = useCallback(() => {
    setDragPath(null)
    setDragFromKey(null)
    setDragOverKey(null)
  }, [])

  const handleColumnDragOver = useCallback(
    (e: DragEvent, columnKey: string) => {
      if (!draggable || dragPath === null) return
      e.preventDefault() // allow the drop
      e.dataTransfer.dropEffect = 'move'
      if (dragOverKey !== columnKey) setDragOverKey(columnKey)
    },
    [draggable, dragPath, dragOverKey],
  )

  const handleColumnDrop = useCallback(
    (e: DragEvent, columnKey: string) => {
      if (!draggable || dragPath === null || !groupByKey) return
      e.preventDefault()
      const path = dragPath
      const from = dragFromKey
      handleDragEnd()
      if (columnKey === from) return // dropped back on its own column
      const newValue = columnKey === UNGROUPED ? '' : columnKey
      onMoveCard?.(path, groupByKey, newValue)
    },
    [draggable, dragPath, dragFromKey, groupByKey, onMoveCard, handleDragEnd],
  )

  // ── Column reorder (drag the header) ──────────────────────────────────────
  // Only when a reorder handler is wired (write access). Dropping a column onto
  // another reorders the live `columns` and persists the whole order as the
  // view's `groupOrder` (with `null` for the ungrouped column).
  const reorderable = !!onReorderColumns && groupWritable && columns.length > 1
  const [colDragKey, setColDragKey] = useState<string | null>(null)
  const [colOverKey, setColOverKey] = useState<string | null>(null)

  const handleColHeaderDragStart = useCallback((e: DragEvent, columnKey: string) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', columnKey)
    setColDragKey(columnKey)
  }, [])

  const handleColHeaderDragEnd = useCallback(() => {
    setColDragKey(null)
    setColOverKey(null)
  }, [])

  const handleColHeaderDragOver = useCallback((e: DragEvent, columnKey: string) => {
    if (!reorderable || colDragKey === null) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (colOverKey !== columnKey) setColOverKey(columnKey)
  }, [reorderable, colDragKey, colOverKey])

  const handleColHeaderDrop = useCallback((e: DragEvent, targetKey: string) => {
    if (!reorderable || colDragKey === null) return
    e.preventDefault()
    const from = colDragKey
    handleColHeaderDragEnd()
    if (from === targetKey) return
    const order = columns.map((c) => c.key)
    const fromIdx = order.indexOf(from)
    const toIdx = order.indexOf(targetKey)
    if (fromIdx < 0 || toIdx < 0) return
    const [moved] = order.splice(fromIdx, 1)
    order.splice(toIdx, 0, moved!)
    // Serialize to groupOrder, mapping the ungrouped sentinel back to null. A column's key is
    // its display string, so numbers and booleans (priority 1, 2, 3) are restored from the
    // raw row value — otherwise the `.base` file would silently change their type to string.
    const typedValue = (key: string): BaseGroupValue => {
      const isTyped = (v: unknown): v is number | boolean =>
        (typeof v === 'number' || typeof v === 'boolean') && String(v) === key
      // The saved order first (it also knows columns that currently have no cards) …
      const listed = view.groupOrder?.find((g) => isTyped(g))
      if (listed !== undefined && listed !== null) return listed
      // … then any row of the board, looking at every value of a multi-value property.
      if (groupByKey) {
        for (const row of rows) {
          const raw = row.values[groupByKey]
          const found = (Array.isArray(raw) ? raw : [raw]).find((v) => isTyped(v))
          if (found !== undefined) return found as number | boolean
        }
      }
      return key
    }
    onReorderColumns?.(order.map((k) => (k === UNGROUPED ? null : typedValue(k))))
  }, [reorderable, colDragKey, columns, groupByKey, rows, view.groupOrder, onReorderColumns, handleColHeaderDragEnd])

  if (!groupBy) {
    return (
      <div className="bases-kanban bases-kanban--error" role="alert">
        {t('basesUi.kanbanNoGroupBy1')} <code>groupBy</code>{t('basesUi.kanbanNoGroupBy2')}
        {' '}<code>groupBy: &lt;Eigenschaft&gt;</code> {t('basesUi.kanbanNoGroupBy3')}
      </div>
    )
  }

  if (rows.length === 0) {
    return <p className="bases-kanban__empty">{t('basesUi.noEntries')}</p>
  }

  return (
    <div className="bases-kanban-view">
      {summaryEntries.length > 0 && (
        <div className="bases-kanban__summary-bar" role="status">
          {summaryEntries.map((s) => (
            <span key={s.col} className="bases-kanban__summary">
              <span className="bases-kanban__summary-col">{columnLabel(s.col)}</span>
              <span className="bases-kanban__summary-label">{s.summary}</span>
              <span className="bases-kanban__summary-value">{formatFormulaValue(s.value)}</span>
            </span>
          ))}
        </div>
      )}
      <div className={layout === 'rows' ? 'bases-kanban bases-kanban--rows' : 'bases-kanban'} role="list" aria-label={t('basesUi.cardsView')} style={boardStyle}>
        {columns.map((column) => {
        const isCollapsed = collapsed[column.key] ?? false
        const isCardDropTarget = draggable && dragOverKey === column.key && dragFromKey !== column.key
        const isColDropTarget = reorderable && colOverKey === column.key && colDragKey !== column.key
        const columnValue = column.key === UNGROUPED ? '' : column.key
        const sectionClass = [
          'bases-kanban__column',
          isCardDropTarget ? 'bases-kanban__column--drop-target' : '',
          isColDropTarget ? 'bases-kanban__column--col-drop-target' : '',
          reorderable && colDragKey === column.key ? 'bases-kanban__column--dragging' : '',
        ].filter(Boolean).join(' ')
        return (
          <section
            key={column.key}
            className={sectionClass}
            role="listitem"
            onDragOver={(e) => {
              if (colDragKey !== null) handleColHeaderDragOver(e, column.key)
              else if (draggable) handleColumnDragOver(e, column.key)
            }}
            onDrop={(e) => {
              if (colDragKey !== null) handleColHeaderDrop(e, column.key)
              else if (draggable) handleColumnDrop(e, column.key)
            }}
            onDragLeave={(e) => {
              // Moving onto a child of this column fires dragleave too; only clear when really leaving it.
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
              setDragOverKey((k) => (k === column.key ? null : k))
              setColOverKey((k) => (k === column.key ? null : k))
            }}
          >
            <div
              className="bases-kanban__column-header-row"
              draggable={reorderable}
              onDragStart={reorderable ? (e) => handleColHeaderDragStart(e, column.key) : undefined}
              onDragEnd={reorderable ? handleColHeaderDragEnd : undefined}
            >
              {reorderable && (
                <GripVertical size={14} aria-hidden="true" className="bases-kanban__column-grip" />
              )}
              <button
                type="button"
                className="bases-kanban__column-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggle(column.key)}
              >
                {isCollapsed
                  ? <ChevronRight size={14} aria-hidden="true" />
                  : <ChevronDown size={14} aria-hidden="true" />}
                <span className="bases-kanban__column-title">{column.label}</span>
                <span className="bases-kanban__column-count">{column.rows.length}</span>
              </button>
              {onAddCard && groupByKey && groupWritable && (
                <button
                  type="button"
                  className="bases-kanban__column-add"
                  aria-label={`Neuer Eintrag in ${column.label}`}
                  title={`Neuer Eintrag in ${column.label}`}
                  onClick={() => onAddCard(groupByKey, columnValue)}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
              )}
            </div>
            {!isCollapsed && (
              <div className="bases-kanban__cards">
                {column.rows.map((row) => (
                  <button
                    key={row.path}
                    type="button"
                    className={
                      cardMovable(row.path) && dragPath === row.path
                        ? 'bases-kanban__card bases-kanban__card--dragging'
                        : 'bases-kanban__card'
                    }
                    draggable={cardMovable(row.path)}
                    onDragStart={cardMovable(row.path) ? (e) => handleCardDragStart(e, row.path, column.key) : undefined}
                    onDragEnd={cardMovable(row.path) ? handleDragEnd : undefined}
                    onClick={() => onOpenNote(row.path)}
                    onContextMenu={(e) => openMenu(e, row.path)}
                    {...longPress}
                    {...hoverPreviewProps('bases', row.path)}
                  >
                    {coverFor(row)}
                    <span className="bases-kanban__card-title">{row.fileName}</span>
                    {chipColumns.map((col) => {
                      const text = firstValue(row, col)
                      return (
                        <span key={col} className={text ? 'bases-kanban__chip' : 'bases-kanban__chip bases-kanban__chip--empty'}>
                          <span className="bases-kanban__chip-key">{columnLabel(col)}</span>
                          <span className="bases-kanban__chip-val">{text || '–'}</span>
                        </span>
                      )
                    })}
                  </button>
                ))}
              </div>
            )}
          </section>
        )
      })}
      </div>
      {cardMenu}
    </div>
  )
})
