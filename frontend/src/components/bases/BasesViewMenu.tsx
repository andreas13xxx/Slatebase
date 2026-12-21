/**
 * View menu of the Bases toolbar: switch, add, rename, duplicate, reorder, delete.
 */

import { memo, useState } from 'react'
import { Settings } from 'lucide-react'
import { type BaseDocument } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { ViewTypeIcon } from './ViewTypeIcon'
import { addView, deleteView, duplicateView, indexAfterMove, moveView, renameView, setViewType } from './base-edit'
import { CommitInput } from './BasesFilterEditor'
import type { DocUpdate } from './base-toolbar-types'
import { useViewTypeIds, viewTypeLabel } from './base-view-types'
import { Popover } from './BasesToolbarPopover'

/** Drag payload type for reordering views (a custom type, so the file drop zone ignores it). */
const VIEW_DRAG_TYPE = 'application/x-slatebase-bases-view'

export const ViewMenu = memo(function ViewMenu({ doc, activeIndex, disabled, onSelectView, onChange, onConfigureView }: {
  doc: BaseDocument
  activeIndex: number
  disabled: boolean
  onSelectView: (index: number) => void
  onChange: (update: DocUpdate) => void
  onConfigureView: (index: number) => void
}) {
  const { t } = useTranslation()
  const active = doc.views[activeIndex]
  const [newName, setNewName] = useState('')
  const [newType, setNewType] = useState<string>('table')
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Reordering views: drag a row, or use its ↑/↓ buttons (the keyboard path).
  const canReorder = !disabled && doc.views.length > 1
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [dropIndex, setDropIndex] = useState<number | null>(null)
  const endDrag = () => { setDragIndex(null); setDropIndex(null) }
  const moveViewTo = (from: number, to: number) => {
    if (from === to) return
    setConfirmDelete(false)
    onChange((d) => moveView(d, from, to))
    // The open view stays the open one, wherever it ends up.
    onSelectView(indexAfterMove(activeIndex, from, to))
  }
  // Built-in types first, then every plugin-registered type (deduplicated).
  const allTypeOptions = useViewTypeIds()
  // "Change type" dropdown: all options plus the active view's own type as a
  // fallback (so an unknown/uninstalled type still shows instead of jumping).
  const typeOptions: string[] = active && !allTypeOptions.includes(active.type)
    ? [...allTypeOptions, active.type]
    : allTypeOptions

  return (
    <Popover label={<><ViewTypeIcon type={active?.type ?? 'table'} className="bases-tb__btn-icon" />{active?.name ?? t('basesToolbar.viewFallback')}</>} title={t('basesToolbar.views')}>
      <div className="bases-tb__section">
        <ul className="bases-tb__list" aria-label={t('basesToolbar.views')}>
          {doc.views.map((v, i) => {
            const label = v.name ?? v.type
            return (
              <li
                key={`${v.type}-${i}`}
                className={dropIndex === i && dragIndex !== null && dragIndex !== i ? 'bases-tb__row bases-tb__row--drop' : 'bases-tb__row'}
                draggable={canReorder}
                onDragStart={(e) => {
                  if (!canReorder) return
                  e.dataTransfer.setData(VIEW_DRAG_TYPE, String(i))
                  e.dataTransfer.effectAllowed = 'move'
                  setDragIndex(i)
                }}
                onDragOver={(e) => {
                  if (dragIndex === null || !e.dataTransfer.types.includes(VIEW_DRAG_TYPE)) return
                  e.preventDefault()
                  setDropIndex(i)
                }}
                onDrop={(e) => {
                  if (dragIndex === null) return
                  e.preventDefault()
                  moveViewTo(dragIndex, i)
                  endDrag()
                }}
                onDragEnd={endDrag}
              >
                <button
                  type="button"
                  className={i === activeIndex ? 'bases-tb__view-item bases-tb__view-item--active' : 'bases-tb__view-item'}
                  aria-current={i === activeIndex ? 'true' : undefined}
                  onClick={() => { setConfirmDelete(false); onSelectView(i) }}
                >
                  <span className="bases-tb__view-name"><ViewTypeIcon type={v.type} className="bases-tb__btn-icon" />{label}</span>
                  <span className="bases-tb__type">{viewTypeLabel(v.type)}</span>
                </button>
                <button
                  type="button"
                  className="bases-tb__icon-btn"
                  aria-label={t('basesToolbar.configureViewNamed', { label })}
                  title={t('basesToolbar.configureViewNamed', { label })}
                  onClick={() => { setConfirmDelete(false); onSelectView(i); onConfigureView(i) }}
                >
                  <Settings aria-hidden="true" className="bases-tb__btn-icon" />
                </button>
                {canReorder && (
                  <>
                    <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupUp', { label: label })} disabled={i === 0} onClick={() => moveViewTo(i, i - 1)}>↑</button>
                    <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupDown', { label: label })} disabled={i === doc.views.length - 1} onClick={() => moveViewTo(i, i + 1)}>↓</button>
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </div>
      {active && (
        <div className="bases-tb__section">
          <p className="bases-tb__hint">{t('basesToolbar.configureView')}</p>
          <div className="bases-tb__row">
            <CommitInput label={t('basesToolbar.viewName')} value={active.name ?? ''} disabled={disabled} onCommit={(name) => onChange((d) => renameView(d, activeIndex, name))} />
          </div>
          <div className="bases-tb__row">
            <select className="bases-tb__select" aria-label={t('basesToolbar.viewType')} value={active.type} disabled={disabled} onChange={(e) => { const type = e.target.value; onChange((d) => setViewType(d, activeIndex, type)) }}>
              {typeOptions.map((ty) => <option key={ty} value={ty}>{viewTypeLabel(ty)}</option>)}
            </select>
          </div>
          {!disabled && (
            <div className="bases-tb__row">
              <button type="button" className="bases-tb__btn" onClick={() => { onChange((d) => duplicateView(d, activeIndex)); onSelectView(activeIndex + 1) }}>
                {t('basesToolbar.duplicate')}
              </button>
              {confirmDelete ? (
                <button
                  type="button"
                  className="bases-tb__btn bases-tb__btn--danger"
                  onClick={() => {
                    onChange((d) => deleteView(d, activeIndex))
                    onSelectView(Math.max(0, Math.min(activeIndex, doc.views.length - 2)))
                    setConfirmDelete(false)
                  }}
                >
                  {t('basesToolbar.reallyDelete')}
                </button>
              ) : (
                <button type="button" className="bases-tb__btn" disabled={doc.views.length <= 1} title={doc.views.length <= 1 ? t('basesToolbar.lastViewNoDelete') : undefined} onClick={() => setConfirmDelete(true)}>
                  {t('basesToolbar.delete')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {!disabled && (
        <div className="bases-tb__section">
          <p className="bases-tb__hint">{t('basesToolbar.newView')}</p>
          <div className="bases-tb__row">
            <input type="text" className="bases-tb__input" aria-label={t('basesToolbar.newViewName')} placeholder={t('basesToolbar.name')} value={newName} onChange={(e) => setNewName(e.target.value)} />
            <select className="bases-tb__select" aria-label={t('basesToolbar.newViewType')} value={newType} onChange={(e) => setNewType(e.target.value)}>
              {allTypeOptions.map((ty) => <option key={ty} value={ty}>{viewTypeLabel(ty)}</option>)}
            </select>
          </div>
          <button
            type="button"
            className="bases-tb__btn bases-tb__btn--primary"
            onClick={() => {
              const name = newName.trim() || viewTypeLabel(newType)
              onChange((d) => addView(d, newType, name))
              onSelectView(doc.views.length)
              setNewName('')
            }}
          >
            {t('basesToolbar.createView')}
          </button>
        </div>
      )}
    </Popover>
  )
})
