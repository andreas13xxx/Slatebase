/**
 * Display options panel of the Bases toolbar (per view type).
 */

import { memo } from 'react'
import { useTranslation } from '../../i18n'
import { ColumnDropdown } from './base-column-dropdown'
import { CARD_RATIO, CARD_SIZE, setCardImageAspectRatio, setBoardSize, setColumnWidth, setCardImageFit, setCardImageProperty, setCardSize, resetColumnSizes, setListIndentProperties, setListMarkers, setListSeparator, setRowHeight } from './base-edit'
import { CommitInput } from './BasesFilterEditor'
import type { PanelProps } from './base-toolbar-types'

/** Display options that exist for one view type only: row height (table) and marker/indent/separator (list). */
export const DisplayPanel = memo(function DisplayPanel({ doc, index, columns, rows, disabled, onChange }: PanelProps) {
  const { t } = useTranslation()
  const view = doc.views[index]
  if (!view) return null
  if (view.type === 'cards' || view.type === 'kanban') {
    const numberOr = (text: string): number | undefined => {
      const n = Number(text.replace(',', '.'))
      return text.trim() !== '' && Number.isFinite(n) ? n : undefined
    }
    // Kanban and grouped cards are board layouts: `columnWidth` is the Kanban column width, `cardSize` the card width of grouped cards.
    const board = view.type === 'kanban' || !!view.groupBy
    const sizeLabel = view.type === 'kanban' ? t('basesToolbar.columnWidth') : t('basesToolbar.cardWidth')
    const boardSizeValue = view.type === 'kanban' ? view.columnWidth ?? view.cardSize : view.cardSize
    return (
      <div className="bases-tb__section">
        {board ? (
          <div className="bases-tb__row">
            <span>{sizeLabel}</span>
            <CommitInput
              value={boardSizeValue !== undefined ? String(boardSizeValue) : ''}
              label={sizeLabel}
              placeholder={t('basesToolbar.automatic')}
              disabled={disabled}
              onCommit={(text) => {
                const setSize = view.type === 'kanban' ? setColumnWidth : setBoardSize
                if (text.trim() === '') { onChange((d) => setSize(d, index, undefined)); return }
                const n = numberOr(text)
                if (n !== undefined) onChange((d) => setSize(d, index, n))
              }}
            />
            <span className="bases-tb__hint">{CARD_SIZE.min}–{CARD_SIZE.max}</span>
          </div>
        ) : (
          <div className="bases-tb__row">
            <span>{t('basesToolbar.cardSize')}</span>
            <CommitInput
              value={String(view.cardSize ?? CARD_SIZE.default)}
              label={t('basesToolbar.cardSize')}
              disabled={disabled}
              onCommit={(text) => { const n = numberOr(text); if (n !== undefined) onChange((d) => setCardSize(d, index, n)) }}
            />
            <span className="bases-tb__hint">{CARD_SIZE.min}–{CARD_SIZE.max}</span>
          </div>
        )}
        <div className="bases-tb__row">
          <span>{t('basesToolbar.imageProperty')}</span>
          <ColumnDropdown
            doc={doc}
            rows={rows}
            columns={columns}
            value={view.image ?? ''}
            label={t('basesToolbar.imageProperty')}
            disabled={disabled}
            allowEmpty
            emptyLabel={t('basesToolbar.none')}
            onChange={(id) => onChange((d) => setCardImageProperty(d, index, id))}
          />
        </div>
        <label className="bases-tb__row">
          <span>{t('basesToolbar.imageFit')}</span>
          <select
            className="bases-tb__select"
            aria-label={t('basesToolbar.imageFit')}
            value={view.imageFit?.trim().startsWith('contain') ? 'contain' : 'cover'}
            disabled={disabled}
            onChange={(e) => { const fit = e.target.value === 'contain' ? 'contain' : 'cover'; onChange((d) => setCardImageFit(d, index, fit)) }}
          >
            <option value="cover">{t('basesToolbar.fitCover')}</option>
            <option value="contain">{t('basesToolbar.fitContain')}</option>
          </select>
        </label>
        <div className="bases-tb__row">
          <span>{t('basesToolbar.imageRatio')}</span>
          <CommitInput
            value={String(view.imageAspectRatio ?? CARD_RATIO.default)}
            label={t('basesToolbar.imageRatio')}
            disabled={disabled}
            onCommit={(text) => { const n = numberOr(text); if (n !== undefined) onChange((d) => setCardImageAspectRatio(d, index, n)) }}
          />
          <span className="bases-tb__hint">{CARD_RATIO.min}–{CARD_RATIO.max}</span>
        </div>
      </div>
    )
  }
  if (view.type === 'table') {
    return (
      <div className="bases-tb__section">
        <label className="bases-tb__row">
          <span>{t('basesToolbar.rowHeight')}</span>
          <select
            className="bases-tb__select"
            aria-label={t('basesToolbar.rowHeight')}
            value={view.rowHeight ?? ''}
            disabled={disabled}
            onChange={(e) => { const value = e.target.value || undefined; onChange((d) => setRowHeight(d, index, value)) }}
          >
            <option value="">{t('basesToolbar.rowShort')}</option>
            <option value="medium">{t('basesToolbar.rowMedium')}</option>
            <option value="tall">{t('basesToolbar.rowTall')}</option>
            <option value="extra">{t('basesToolbar.rowExtra')}</option>
            {view.rowHeight && !['medium', 'tall', 'extra'].includes(view.rowHeight) && <option value={view.rowHeight}>{view.rowHeight}</option>}
          </select>
        </label>
        <div className="bases-tb__row">
          <span>{t('basesToolbar.columnWidths')}</span>
          <button
            type="button"
            className="bases-tb__link-btn"
            disabled={disabled || !view.columnSize}
            onClick={() => onChange((d) => resetColumnSizes(d, index))}
          >
            {t('basesToolbar.reset')}
          </button>
          <span className="bases-tb__hint">{t('basesToolbar.dragColumnEdge')}</span>
        </div>
      </div>
    )
  }
  return (
    <div className="bases-tb__section">
      <label className="bases-tb__row">
        <span>{t('basesToolbar.markers')}</span>
        <select
          className="bases-tb__select"
          aria-label={t('basesToolbar.markers')}
          value={view.markers ?? ''}
          disabled={disabled}
          onChange={(e) => { const value = e.target.value || undefined; onChange((d) => setListMarkers(d, index, value)) }}
        >
          <option value="">{t('basesToolbar.markersBullets')}</option>
          <option value="number">{t('basesToolbar.markersNumbers')}</option>
          <option value="none">{t('basesToolbar.none')}</option>
          {view.markers && !['number', 'none'].includes(view.markers) && <option value={view.markers}>{view.markers}</option>}
        </select>
      </label>
      <label className="bases-tb__row">
        <input
          type="checkbox"
          checked={view.indentProperties === true}
          disabled={disabled}
          onChange={(e) => { const checked = e.target.checked; onChange((d) => setListIndentProperties(d, index, checked)) }}
        />
        <span>{t('basesToolbar.indentProperties')}</span>
      </label>
      {view.indentProperties !== true && (
      <div className="bases-tb__row">
        <span>{t('basesToolbar.separator')}</span>
        <CommitInput
          value={view.separator ?? ''}
          label={t('basesToolbar.separator')}
          placeholder=","
          disabled={disabled}
          onCommit={(value) => onChange((d) => setListSeparator(d, index, value))}
        />
      </div>
      )}
    </div>
  )
})
