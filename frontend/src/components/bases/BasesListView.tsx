/**
 * BasesListView — renders a base's rows as a flat list, one entry per note.
 *
 * The `list` view type (Obsidian) is the simplest built-in view: optional
 * collapsible groups (`groupBy`/`groupOrder`), no columns grid — each note is one clickable row showing its file name as the
 * title and the view's configured properties as a compact labelled line beneath.
 * Formula columns are evaluated read-only (the table view owns formula sorting);
 * property editing stays in the table view and the note, exactly as the Kanban
 * (cards) view defers it. Whole-list summaries are shown as a header bar, the
 * same shape the Kanban view uses.
 *
 * Runs on the same query pipeline as the table — `BasesView` hands it the
 * already-fetched, already-sorted `rows`.
 */

import { hoverPreviewProps } from '../hoverPreviewTrigger'
import { useTranslation } from '../../i18n'
import { Fragment, memo, useCallback, useMemo } from 'react'
import type { ReactNode } from 'react'
import type { BaseDocument, BaseRow, BaseView, ComputedSummaries, FormulaValue } from '@slatebase/shared-contracts'
import { groupRows, groupLabel, useCollapsedGroups } from './base-groups'
import { computeSummaries, formatFormulaValue, evaluateFormulaColumn, rowValueKey } from '@slatebase/shared-contracts'
import { columnLabel as baseColumnLabel } from './base-edit'
import { formulaKeyOf } from './base-numeric-columns'
import { BaseFormulaValue } from './BaseFormulaValue'

export interface BasesListViewProps {
  doc: BaseDocument
  view: BaseView
  rows: BaseRow[]
  /** Vault of the rows, so an `image(...)` formula value can load a vault file. */
  vaultId?: string
  /** The row `this` stands for in formulas (the host note), if any. */
  thisRow?: BaseRow | undefined
  /** Open a note by its vault-relative path. */
  onOpenNote: (path: string) => void
}

/** First scalar value of a row property, as a display string ('' when absent). */
function firstValue(row: BaseRow, key: string): string {
  if (key === 'file.name') return row.fileName
  const v = row.values[rowValueKey(key)]
  if (Array.isArray(v)) return v.map((x) => String(x)).join(', ')
  if (v === undefined || v === null) return ''
  return String(v)
}

export const BasesListView = memo(function BasesListView({
  doc, view, rows, vaultId, thisRow, onOpenNote,
}: BasesListViewProps) {
  const { t } = useTranslation()
  const formulaKeys = useMemo(() => new Set(Object.keys(doc.formulas ?? {})), [doc.formulas])

  // The columns shown under each entry: the view's configured columns minus the
  // file name (it is the entry title). Formula columns are kept but evaluated
  // read-only below.
  const detailColumns = useMemo(() => {
    const configured = view.order ?? Object.keys(doc.properties ?? {})
    return configured.filter((c) => c !== 'file.name')
  }, [view.order, doc.properties])

  const columnLabel = useCallback(
    (col: string): string => baseColumnLabel(doc, col),
    [doc],
  )

  // Value for one detail column: a formula column is evaluated per row; any
  // other column reads the row's property value.
  const formulaValue = useCallback(
    (row: BaseRow, col: string): FormulaValue | undefined => {
      const key = formulaKeyOf(col, formulaKeys)
      if (key === null) return undefined
      const result = evaluateFormulaColumn(doc, row, key, thisRow)
      return result.ok ? result.value : '#ERR'
    },
    [formulaKeys, doc, thisRow],
  )

  const cellText = useCallback(
    (row: BaseRow, col: string): string => {
      const value = formulaValue(row, col)
      return value !== undefined ? formatFormulaValue(value) : firstValue(row, col)
    },
    [formulaValue],
  )

  // What a non-empty cell shows: a formula value may be an icon, an image or HTML; everything else is its text.
  const cellNode = useCallback(
    (row: BaseRow, col: string, text: string): ReactNode => {
      const value = formulaValue(row, col)
      return value !== undefined ? <BaseFormulaValue value={value} vaultId={vaultId} sourcePath={row.path} /> : text
    },
    [formulaValue, vaultId],
  )

  const summaries: ComputedSummaries = useMemo(
    () => computeSummaries(rows, view, doc),
    [rows, view, doc],
  )
  const summaryEntries = useMemo(
    () => Object.entries(summaries).map(([col, s]) => ({ col, ...s })),
    [summaries],
  )

  const groups = useMemo(() => groupRows(rows, view), [rows, view])
  const [collapsed, toggleGroup] = useCollapsedGroups()
  const groupPropertyLabel = columnLabel(view.groupBy?.property ?? '')

  // Markers: Obsidian writes `number` or `none`; absent (or anything else) is a bullet.
  const markerKind = view.markers === 'number' || view.markers === 'none' ? view.markers : 'bullet'
  const listClass = `bases-list bases-list--${markerKind}`
  // Obsidian: with "indent properties" off the values run on in one line, divided by the separator
  // (default a comma); with it on each property is its own indented item and the separator is not used.
  const indent = view.indentProperties === true
  const separator = view.separator ?? ','
  const joiner = /\s$/.test(separator) ? separator : `${separator} `

  const renderItem = (row: BaseRow) => (
          <li key={row.path} className="bases-list__item">
            <button
              type="button"
              className="bases-list__entry"
              onClick={() => onOpenNote(row.path)}
              {...hoverPreviewProps('bases', row.path)}
            >
              <span className="bases-list__title">{row.fileName}</span>
              {detailColumns.length > 0 && (
                indent ? (
                  <span className="bases-list__details bases-list__details--indent">
                    {detailColumns.map((col) => {
                      const text = cellText(row, col)
                      if (!text) return null
                      return (
                        <span key={col} className="bases-list__chip">
                          <span className="bases-list__chip-key">{columnLabel(col)}</span>
                          <span className="bases-list__chip-val">{cellNode(row, col, text)}</span>
                        </span>
                      )
                    })}
                  </span>
                ) : (
                  <span className="bases-list__details bases-list__details--joined">
                    {detailColumns
                      .map((col) => ({ col, text: cellText(row, col) }))
                      .filter((c) => c.text !== '')
                      .map((c, i) => <Fragment key={c.col}>{i > 0 && joiner}{cellNode(row, c.col, c.text)}</Fragment>)}
                  </span>
                )
              )}
            </button>
          </li>
  )

  if (rows.length === 0) {
    return <p className="bases-list__empty">{t('basesUi.noEntries')}</p>
  }

  return (
    <div className="bases-list-view">
      {summaryEntries.length > 0 && (
        <div className="bases-list__summary-bar" role="status">
          {summaryEntries.map((s) => (
            <span key={s.col} className="bases-list__summary">
              <span className="bases-list__summary-col">{columnLabel(s.col)}</span>
              <span className="bases-list__summary-label">{s.summary}</span>
              <span className="bases-list__summary-value">{formatFormulaValue(s.value)}</span>
            </span>
          ))}
        </div>
      )}
      {groups ? (
        <div className="bases-list-groups" role="list" aria-label={t('basesUi.listView')}>
          {groups.map((g) => (
            <section key={g.key} className="bases-list__group" role="listitem">
              <button
                type="button"
                className="bases-list__group-btn"
                aria-expanded={!collapsed[g.key]}
                onClick={() => toggleGroup(g.key)}
              >
                <span aria-hidden="true">{collapsed[g.key] ? '▶' : '▼'} </span>
                {groupLabel(g.key, groupPropertyLabel)}
                <span className="bases-list__group-count"> ({g.rows.length})</span>
              </button>
              {!collapsed[g.key] && <ul className={listClass}>{g.rows.map(renderItem)}</ul>}
            </section>
          ))}
        </div>
      ) : (
        <ul className={listClass} role="list" aria-label={t('basesUi.listView')}>
          {rows.map(renderItem)}
        </ul>
      )}
    </div>
  )
})
