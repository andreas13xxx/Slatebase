/**
 * Group panel of the Bases toolbar (group-by property, order, value list).
 */

import { memo, useMemo } from 'react'
import { rowValueKey, type BaseDocument, type BaseRow, type BaseView } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { ColumnDropdown } from './base-column-dropdown'
import { columnLabel, setGroupBy, setGroupOrder } from './base-edit'
import { CommitInput } from './BasesFilterEditor'
import { groupLabel, groupRows, UNGROUPED } from './base-groups'
import type { DocUpdate, PanelProps } from './base-toolbar-types'

export const GroupPanel = memo(function GroupPanel({ doc, index, columns, rows, disabled, onChange }: PanelProps) {
  const { t } = useTranslation()
  const view = doc.views[index]
  const groupBy = view?.groupBy
  return (
    <div className="bases-tb__section">
      <div className="bases-tb__row">
        <ColumnDropdown
          doc={doc}
          rows={rows}
          columns={columns}
          value={groupBy?.property ?? ''}
          label={t('basesToolbar.groupBy')}
          disabled={disabled}
          allowEmpty
          emptyLabel={t('basesToolbar.noGrouping')}
          onChange={(property) => onChange((d) => setGroupBy(d, index, property ? { property, direction: groupBy?.direction ?? 'ASC' } : undefined))}
        />
        {groupBy && (
          <select
            className="bases-tb__select"
            aria-label={t('basesToolbar.groupOrder')}
            value={view?.groupOrder ? 'MANUAL' : groupBy.direction?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC'}
            disabled={disabled}
            onChange={(e) => {
              const choice = e.target.value
              if (choice === 'MANUAL') {
                // Manual order starts from the order the groups show in now.
                const keys = view ? groupRows(rows, { ...view, groupOrder: undefined })?.map((g) => g.key) ?? [] : []
                onChange((d) => setGroupOrder(d, index, keys.map((k) => (k === UNGROUPED ? null : k)), true))
              } else {
                // Back to automatic: drop the explicit list, then sort by the chosen direction.
                onChange((d) => setGroupBy(setGroupOrder(d, index, []), index, { property: groupBy.property, direction: choice }))
              }
            }}
          >
            <option value="ASC">{t('basesToolbar.asc')}</option>
            <option value="DESC">{t('basesToolbar.desc')}</option>
            <option value="MANUAL">{t('basesToolbar.manual')}</option>
          </select>
        )}
      </div>
      {view && groupBy && <GroupValuesSection doc={doc} index={index} view={view} rows={rows} disabled={disabled} onChange={onChange} />}
    </div>
  )
})

/** Show/hide, reorder and add the groups of the grouping property (`groupOrder`). */
const GroupValuesSection = memo(function GroupValuesSection({ doc, index, view, rows, disabled, onChange }: {
  doc: BaseDocument; index: number; view: BaseView; rows: BaseRow[]; disabled: boolean; onChange: (update: DocUpdate) => void
}) {
  const { t } = useTranslation()
  const property = view.groupBy?.property ?? ''
  const propertyLabel = columnLabel(doc, rowValueKey(property))
  const observed = useMemo(() => (groupRows(rows, { ...view, groupOrder: undefined })?.map((g) => g.key) ?? []), [rows, view])
  const listed = useMemo(() => (view.groupOrder ?? []).map((g) => (g === null ? UNGROUPED : String(g))), [view.groupOrder])
  const visible = view.groupOrder ? listed.filter((k, i) => listed.indexOf(k) === i) : observed
  const hidden = observed.filter((k) => !visible.includes(k))
  const write = (keys: string[]) => onChange((d) => setGroupOrder(d, index, keys.map((k) => (k === UNGROUPED ? null : k)), true))
  const move = (i: number, by: -1 | 1) => {
    const next = [...visible]
    const [item] = next.splice(i, 1)
    if (item !== undefined) next.splice(i + by, 0, item)
    write(next)
  }
  const count = (key: string) => observed.includes(key) ? (groupRows(rows, { ...view, groupOrder: undefined })?.find((g) => g.key === key)?.rows.length ?? 0) : 0

  return (
    <>
      <p className="bases-tb__hint">{t('basesToolbar.groups')}</p>
      {!disabled && (
        <div className="bases-tb__row">
          <button type="button" className="bases-tb__link-btn" disabled={hidden.length === 0} onClick={() => write([...visible, ...hidden])}>{t('basesToolbar.showAllGroups')}</button>
          <button type="button" className="bases-tb__link-btn" disabled={visible.length === 0} onClick={() => write([])}>{t('basesToolbar.hideAllGroups')}</button>
        </div>
      )}
      <ul className="bases-tb__list" aria-label={t('basesToolbar.shownGroups')}>
        {visible.map((key, i) => (
          <li key={key} className="bases-tb__row">
            <label className="bases-tb__check">
              <input type="checkbox" checked disabled={disabled} onChange={() => write(visible.filter((k) => k !== key))} />
              <span className="bases-tb__col-label">{groupLabel(key, propertyLabel)}</span>
              <span className="bases-tb__col-id">{count(key)}</span>
            </label>
            <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupUp', { label: groupLabel(key, propertyLabel) })} disabled={disabled || i === 0} onClick={() => move(i, -1)}>↑</button>
            <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupDown', { label: groupLabel(key, propertyLabel) })} disabled={disabled || i === visible.length - 1} onClick={() => move(i, 1)}>↓</button>
          </li>
        ))}
      </ul>
      {hidden.length > 0 && (
        <>
          <p className="bases-tb__hint">{t('basesToolbar.hidden')}</p>
          <ul className="bases-tb__list" aria-label={t('basesToolbar.hiddenGroups')}>
            {hidden.map((key) => (
              <li key={key} className="bases-tb__row">
                <label className="bases-tb__check">
                  <input type="checkbox" checked={false} disabled={disabled} onChange={() => write([...visible, key])} />
                  <span className="bases-tb__col-label">{groupLabel(key, propertyLabel)}</span>
                  <span className="bases-tb__col-id">{count(key)}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {!disabled && (
        <CommitInput
          label={t('basesToolbar.addGroup')}
          placeholder={t('basesToolbar.addGroupPh')}
          value=""
          onCommit={(name) => { const n = name.trim(); if (n && !visible.includes(n)) write([...visible, n]) }}
        />
      )}
    </>
  )
})
