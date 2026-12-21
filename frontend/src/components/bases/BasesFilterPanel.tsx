/**
 * Filter panel of the Bases toolbar: the view filter and the all-views filter.
 */

import { memo, useState } from 'react'
import { type BaseFilterNode } from '@slatebase/shared-contracts'
import { useTranslation } from '../../i18n'
import { rootGroup, setDocFilter, setViewFilter } from './base-edit'
import { BasesFilterEditor } from './BasesFilterEditor'
import { moveFilterBetweenScopes } from './base-filter-tree'
import type { PanelProps } from './base-toolbar-types'

export const FilterPanel = memo(function FilterPanel({ doc, index, columns, rows, disabled, onChange }: PanelProps) {
  const { t } = useTranslation()
  const [scope, setScope] = useState<'view' | 'all'>('view')
  const view = doc.views[index]
  const node: BaseFilterNode | undefined = scope === 'view' ? view?.filters : doc.filters
  return (
    <div className="bases-tb__section">
      <div className="bases-tb__tabs" role="tablist" aria-label={t('basesToolbar.scope')}>
        <button type="button" role="tab" aria-selected={scope === 'view'} className={scope === 'view' ? 'bases-tb__tab bases-tb__tab--active' : 'bases-tb__tab'} onClick={() => setScope('view')}>
          {t('basesToolbar.thisView')}
        </button>
        <button type="button" role="tab" aria-selected={scope === 'all'} className={scope === 'all' ? 'bases-tb__tab bases-tb__tab--active' : 'bases-tb__tab'} onClick={() => setScope('all')}>
          {t('basesToolbar.allViews')}
        </button>
      </div>
      <BasesFilterEditor
        root={rootGroup(node)}
        doc={doc}
        rows={rows}
        columns={columns}
        disabled={disabled}
        scopeMove={{
          label: scope === 'view' ? t('basesToolbar.moveToAll') : t('basesToolbar.moveToThis'),
          onMove: (path) => onChange((d) => moveFilterBetweenScopes(d, index, scope === 'view' ? 'view' : 'all', path)),
        }}
        onChange={(update) => onChange((d) => (scope === 'view'
          ? setViewFilter(d, index, update(rootGroup(d.views[index]?.filters)))
          : setDocFilter(d, update(rootGroup(d.filters)))))}
      />
    </div>
  )
})
