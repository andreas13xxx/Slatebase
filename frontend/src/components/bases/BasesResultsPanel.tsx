/**
 * Results panel of the Bases toolbar: match count, limit, copy and CSV.
 */

import { memo } from 'react'
import { type BaseDocument } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { setLimit } from './base-edit'
import { CommitInput } from './BasesFilterEditor'
import type { DocUpdate } from './base-toolbar-types'

/** Results: how many rows the view shows, plus copying and exporting what is shown. */
export const ResultsPanel = memo(function ResultsPanel({ doc, index, disabled, onChange, onCopyTable, onExportCsv }: {
  doc: BaseDocument
  index: number
  disabled: boolean
  onChange: (update: DocUpdate) => void
  onCopyTable?: (() => void) | undefined
  onExportCsv?: (() => void) | undefined
}) {
  const { t } = useTranslation()
  const view = doc.views[index]
  if (!view) return null
  return (
    <div className="bases-tb__section">
      <div className="bases-tb__row">
        <span>Limit</span>
        <CommitInput
          value={view.limit !== undefined ? String(view.limit) : ''}
          label={t('basesToolbar.limitResults')}
          placeholder={t('basesToolbar.noLimit')}
          disabled={disabled}
          onCommit={(text) => {
            const n = Number(text.trim())
            const limit = text.trim() !== '' && Number.isFinite(n) && n >= 1 ? n : undefined
            onChange((d) => setLimit(d, index, limit))
          }}
        />
      </div>
      <p className="bases-tb__hint">{t('basesToolbar.limitHint')}</p>
      {(onCopyTable || onExportCsv) && (
        <div className="bases-tb__row">
          {onCopyTable && <button type="button" className="bases-tb__btn" onClick={onCopyTable}>{t('basesToolbar.copyTable')}</button>}
          {onExportCsv && <button type="button" className="bases-tb__btn" onClick={onExportCsv}>{t('basesToolbar.exportCsv')}</button>}
        </div>
      )}
    </div>
  )
})
