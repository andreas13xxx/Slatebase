/**
 * Sort panel of the Bases toolbar.
 */

import { memo } from 'react'
import { type BaseSortClause } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { columnType } from './base-column-type'
import { sortLabelKeys } from './base-operators'
import { ColumnDropdown } from './base-column-dropdown'
import { setSort } from './base-edit'
import type { PanelProps } from './base-toolbar-types'

export const SortPanel = memo(function SortPanel({ doc, index, columns, rows, disabled, onChange }: PanelProps) {
  const { t } = useTranslation()
  const sort: BaseSortClause[] = doc.views[index]?.sort ?? []
  const edit = (fn: (current: BaseSortClause[]) => BaseSortClause[]) =>
    onChange((d) => setSort(d, index, fn(d.views[index]?.sort ?? [])))
  const update = (i: number, patch: Partial<BaseSortClause>) => edit((cur) => cur.map((s, k) => (k === i ? { ...s, ...patch } : s)))
  const move = (i: number, by: -1 | 1) => edit((cur) => {
    const next = [...cur]
    const [item] = next.splice(i, 1)
    if (item) next.splice(i + by, 0, item)
    return next
  })
  const unused = columns.find((c) => !sort.some((s) => s.column === c.id))

  return (
    <div className="bases-tb__section">
      {sort.length === 0 && <p className="bases-tb__hint">{t('basesToolbar.noSort')}</p>}
      {sort.map((s, i) => (
        <div key={`${s.column}-${i}`} className="bases-tb__row">
          <ColumnDropdown doc={doc} rows={rows} columns={columns} value={s.column} label={t('basesToolbar.sortBy')} disabled={disabled} onChange={(id) => update(i, { column: id })} />
          <select
            className="bases-tb__select"
            aria-label={t('basesToolbar.direction')}
            value={s.direction ?? 'asc'}
            disabled={disabled}
            onChange={(e) => update(i, { direction: e.target.value as 'asc' | 'desc' })}
          >
            <option value="asc">{t(`basesToolbar.${sortLabelKeys(columnType(doc, s.column, rows)).asc}` as 'basesToolbar.asc')}</option>
            <option value="desc">{t(`basesToolbar.${sortLabelKeys(columnType(doc, s.column, rows)).desc}` as 'basesToolbar.desc')}</option>
          </select>
          <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.moveUp')} disabled={disabled || i === 0} onClick={() => move(i, -1)}>↑</button>
          <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.moveDown')} disabled={disabled || i === sort.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.removeSort')} disabled={disabled} onClick={() => edit((cur) => cur.filter((_, k) => k !== i))}>×</button>
        </div>
      ))}
      {!disabled && unused && (
        <button type="button" className="bases-tb__link-btn" onClick={() => edit((cur) => [...cur, { column: unused.id, direction: 'asc' }])}>
          {t('basesToolbar.addSort')}
        </button>
      )}
    </div>
  )
})
