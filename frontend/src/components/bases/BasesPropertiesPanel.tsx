/**
 * Properties panel of the Bases toolbar: columns, display names, summaries and formulas.
 */

import { memo, useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { type BaseDocument } from '@slatebase/shared-contracts'
import { useTranslation, translateNow } from '../../i18n'
import { ColumnTypeIcon } from './base-column-icon'
import { ColumnOptionText } from './base-column-dropdown'
import { addFormula, columnEntry, effectiveColumns, isValidFormulaName, removeFormula, setFormula, setDisplayName, setViewSummary, SUMMARY_GROUPS, summaryLabel, setOrder, type ColumnChoice } from './base-edit'
import { CommitInput } from './BasesFilterEditor'
import type { DocUpdate, PanelProps } from './base-toolbar-types'

const summaryName = summaryLabel

/** Localised heading of a summary group. */
function groupName(label: string): string {
  return SUMMARY_GROUP_KEYS.has(label) ? translateNow(`basesToolbar.sumgroup_${label}` as 'basesToolbar.sumgroup_Alle') : label
}
const SUMMARY_GROUP_KEYS: ReadonlySet<string> = new Set(SUMMARY_GROUPS.map((g) => g.label))

export const PropertiesPanel = memo(function PropertiesPanel({ doc, index, columns, rows, disabled, onChange }: PanelProps) {
  const { t } = useTranslation()
  const shown = effectiveColumns(doc, doc.views[index])
  const choiceOf = (id: string): ColumnChoice => columns.find((c) => c.id === id) ?? { id, label: id }
  const labelOf = (id: string) => choiceOf(id).label
  const hidden = columns.filter((c) => !shown.includes(c.id))
  const edit = (fn: (current: string[]) => string[]) =>
    onChange((d) => setOrder(d, index, fn(effectiveColumns(d, d.views[index]))))
  const move = (i: number, by: -1 | 1) => edit((cur) => {
    const next = [...cur]
    const [item] = next.splice(i, 1)
    if (item !== undefined) next.splice(i + by, 0, item)
    return next
  })
  // One column at a time shows its options (header text, summary) under its row.
  const [openOptions, setOpenOptions] = useState<string | null>(null)
  const view = doc.views[index]
  const customSummaries = Object.keys(doc.summaries ?? {})

  return (
    <div className="bases-tb__section">
      <ul className="bases-tb__list" aria-label={t('basesToolbar.shownProperties')}>
        {shown.map((id, i) => {
          const summary = columnEntry(view?.summaries, id) ?? ''
          const known = customSummaries.includes(summary) || SUMMARY_GROUPS.some((g) => g.names.includes(summary))
          return (
            <li
              key={id}
              className="bases-tb__prop"
              onKeyDown={(e) => {
                // Alt+↑/↓ moves the property the focus is in, like Obsidian's list; focus stays on the control.
                if (disabled || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
                const by = e.key === 'ArrowUp' ? -1 : 1
                if (i + by < 0 || i + by >= shown.length) return
                e.preventDefault()
                const focused = e.target instanceof HTMLElement ? e.target : null
                move(i, by)
                // A keyed re-order moves the DOM node, which drops focus: put it back once the list re-rendered.
                requestAnimationFrame(() => { if (focused?.isConnected) focused.focus() })
              }}
            >
              <div className="bases-tb__row">
                <label className="bases-tb__check">
                  <input type="checkbox" checked disabled={disabled} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onChange={() => edit((cur) => cur.filter((c) => c !== id))} />
                  <ColumnTypeIcon doc={doc} col={id} rows={rows} />
                  <ColumnOptionText choice={choiceOf(id)} />
                </label>
                <button
                  type="button"
                  className={openOptions === id || summary ? 'bases-tb__icon-btn bases-tb__icon-btn--active' : 'bases-tb__icon-btn'}
                  aria-label={t('basesToolbar.optionsFor', { label: labelOf(id) })}
                  aria-expanded={openOptions === id}
                  onClick={() => setOpenOptions((cur) => (cur === id ? null : id))}
                >
                  <SlidersHorizontal size={14} aria-hidden="true" />
                </button>
                <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupUp', { label: labelOf(id) })} disabled={disabled || i === 0} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.groupDown', { label: labelOf(id) })} disabled={disabled || i === shown.length - 1} onClick={() => move(i, 1)}>↓</button>
              </div>
              {openOptions === id && (
                <div className="bases-tb__prop-options">
                  <div className="bases-tb__row">
                    <span>{t('basesToolbar.displayName')}</span>
                    <CommitInput
                      label={t('basesToolbar.displayNameFor', { label: labelOf(id) })}
                      placeholder={id}
                      value={columnEntry(doc.properties, id)?.displayName ?? ''}
                      disabled={disabled}
                      onCommit={(name) => onChange((d) => setDisplayName(d, id, name))}
                    />
                  </div>
                  <label className="bases-tb__row">
                    <span>{t('basesToolbar.summary')}</span>
                    <select
                      className="bases-tb__select"
                      aria-label={t('basesToolbar.summaryFor', { label: labelOf(id) })}
                      value={summary}
                      disabled={disabled}
                      onChange={(e) => { const name = e.target.value || undefined; onChange((d) => setViewSummary(d, index, id, name)) }}
                    >
                      <option value="">{t('basesToolbar.none')}</option>
                      {SUMMARY_GROUPS.map((g) => (
                        <optgroup key={g.label} label={groupName(g.label)}>
                          {g.names.map((n) => <option key={n} value={n}>{summaryName(n)}</option>)}
                        </optgroup>
                      ))}
                      {customSummaries.length > 0 && (
                        <optgroup label={t('basesToolbar.summaryCustom')}>
                          {customSummaries.map((n) => <option key={n} value={n}>{n}</option>)}
                        </optgroup>
                      )}
                      {summary && !known && <option value={summary}>{summary}</option>}
                    </select>
                  </label>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {hidden.length > 0 && (
        <>
          <p className="bases-tb__hint">{t('basesToolbar.hidden')}</p>
          <ul className="bases-tb__list" aria-label={t('basesToolbar.hiddenProperties')}>
            {hidden.map((c) => (
              <li key={c.id} className="bases-tb__row">
                <label className="bases-tb__check">
                  <input type="checkbox" checked={false} disabled={disabled} onChange={() => edit((cur) => (cur.includes(c.id) ? cur : [...cur, c.id]))} />
                  <ColumnTypeIcon doc={doc} col={c.id} rows={rows} />
                  <ColumnOptionText choice={c} />
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {!disabled && (
        <CommitInput
          label={t('basesToolbar.addProperty')}
          placeholder={t('basesToolbar.addPropertyPh')}
          value=""
          onCommit={(name) => { const n = name.trim(); if (n) edit((cur) => (cur.includes(n) ? cur : [...cur, n])) }}
        />
      )}
      <FormulaSection doc={doc} index={index} disabled={disabled} onChange={onChange} />
    </div>
  )
})

/** Add / list / remove the document's formula columns (inside the Properties panel). */
const FormulaSection = memo(function FormulaSection({ doc, index, disabled, onChange }: {
  doc: BaseDocument; index: number; disabled: boolean; onChange: (update: DocUpdate) => void
}) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [expr, setExpr] = useState('')
  const formulas = Object.entries(doc.formulas ?? {})
  const nameOk = name.trim() === '' || isValidFormulaName(doc, name)
  const canAdd = name.trim() !== '' && expr.trim() !== '' && isValidFormulaName(doc, name)

  const add = () => {
    if (!canAdd) return
    onChange((d) => addFormula(d, index, name, expr))
    setName('')
    setExpr('')
  }

  return (
    <div className="bases-tb__section">
      <p className="bases-tb__hint">{t('basesToolbar.formulas')}</p>
      {formulas.length === 0 && <p className="bases-tb__hint">{t('basesToolbar.noFormula')}</p>}
      <ul className="bases-tb__list" aria-label={t('basesToolbar.formulas')}>
        {formulas.map(([key, expression]) => (
          <li key={key} className="bases-tb__row">
            <span className="bases-tb__formula-name">{key}</span>
            {disabled
              ? <code className="bases-tb__formula-expr" title={expression}>{expression}</code>
              : <FormulaExpressionInput name={key} expression={expression} onCommit={(next) => onChange((d) => setFormula(d, key, next))} />}
            {!disabled && (
              <button type="button" className="bases-tb__icon-btn" aria-label={t('basesToolbar.removeFormula', { name: key })} onClick={() => onChange((d) => removeFormula(d, key))}>×</button>
            )}
          </li>
        ))}
      </ul>
      {!disabled && (
        <div className="bases-tb__formula-add">
          <input
            type="text"
            className={nameOk ? 'bases-tb__input' : 'bases-tb__input bases-tb__input--invalid'}
            aria-label={t('basesToolbar.formulaName')}
            placeholder={t('basesToolbar.formulaNamePh')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <input
            type="text"
            className="bases-tb__input bases-tb__input--grow"
            aria-label={t('basesToolbar.formulaExpr')}
            placeholder={t('basesToolbar.formulaExprPh')}
            value={expr}
            onChange={(e) => setExpr(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') add() }}
          />
          <button type="button" className="bases-tb__btn bases-tb__btn--primary" disabled={!canAdd} onClick={add}>
            {t('basesToolbar.add')}
          </button>
        </div>
      )}
    </div>
  )
})

/**
 * Edits one formula's expression. A draft while typing, written on blur or Enter (Escape restores
 * the saved text), so the `.base` is not rewritten per keystroke.
 */
function FormulaExpressionInput({ name, expression, onCommit }: { name: string; expression: string; onCommit: (expression: string) => void }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(expression)
  const [prev, setPrev] = useState(expression)
  // A new saved expression (from the file) replaces the draft, React's "adjust state on prop change".
  if (prev !== expression) { setPrev(expression); setDraft(expression) }
  const commit = () => { if (draft.trim() !== '' && draft !== expression) onCommit(draft) }
  return (
    <input
      type="text"
      className="bases-tb__input bases-tb__input--grow bases-tb__formula-expr"
      aria-label={t('basesToolbar.editFormula', { name })}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        else if (e.key === 'Escape') { e.stopPropagation(); setDraft(expression) }
      }}
    />
  )
}
