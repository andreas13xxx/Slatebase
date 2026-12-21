/**
 * BasesSummaryBar — the summaries of a view (or of one group) as a row of labelled values, used
 * above the list and Kanban views and under each list group. The table shows its summaries in a
 * footer row instead. No live region: the values change with every refresh and would be
 * announced over and over.
 */

import { memo } from 'react'
import type { ComputedSummaries } from '@slatebase/shared-contracts'
import { formatFormulaValue } from '@slatebase/shared-contracts'
import { summaryLabel } from './base-edit'

export interface BasesSummaryBarProps {
  summaries: ComputedSummaries
  /** CSS block of the hosting view, e.g. `bases-list` → `bases-list__summary-bar`. */
  block: 'bases-list' | 'bases-kanban'
  /** Display label of a column id. */
  columnLabel: (col: string) => string
}

export const BasesSummaryBar = memo(function BasesSummaryBar({ summaries, block, columnLabel }: BasesSummaryBarProps) {
  const entries = Object.entries(summaries)
  if (entries.length === 0) return null
  return (
    <div className={`${block}__summary-bar`}>
      {entries.map(([col, s]) => (
        <span key={col} className={`${block}__summary`} title={s.error}>
          <span className={`${block}__summary-col`}>{columnLabel(col)}</span>
          <span className={`${block}__summary-label`}>{summaryLabel(s.summary)}</span>
          <span className={`${block}__summary-value`}>{s.error ? '#ERR' : formatFormulaValue(s.value)}</span>
        </span>
      ))}
    </div>
  )
})
