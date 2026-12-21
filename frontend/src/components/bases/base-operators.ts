/**
 * Which filter operators and sort-direction labels fit a column type, as in Obsidian's
 * Bases: text compares by `contains`/`starts with`, numbers and dates by `<`/`>`, a checkbox is
 * only true or false, a list can only contain a value.
 */

import type { BaseColumnType } from './base-column-type'
import type { Operator } from './base-edit'

const TEXT_OPS: Operator[] = ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'endsWith', 'empty', 'notEmpty']
const ORDERED_OPS: Operator[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'empty', 'notEmpty']
const CHECKBOX_OPS: Operator[] = ['eq', 'neq', 'empty', 'notEmpty']
const LIST_OPS: Operator[] = ['contains', 'notContains', 'empty', 'notEmpty']
/** Operators that name their own property (`file.tags` / `file.folder`), offered for every column. */
const FILE_OPS: Operator[] = ['hasTag', 'inFolder']
/** A formula can yield any type, so it offers everything. */
const ALL_OPS: Operator[] = ['eq', 'neq', 'contains', 'notContains', 'startsWith', 'endsWith', 'empty', 'notEmpty', 'gt', 'gte', 'lt', 'lte']

const OPS_BY_TYPE: Record<BaseColumnType, Operator[]> = {
  text: TEXT_OPS, file: TEXT_OPS, link: LIST_OPS, tags: LIST_OPS, list: LIST_OPS,
  number: ORDERED_OPS, date: ORDERED_OPS, time: ORDERED_OPS, checkbox: CHECKBOX_OPS, formula: ALL_OPS,
}

/**
 * The operators to offer for a column of `type`, in menu order. `current` (the operator an existing
 * condition already uses) is always kept, so opening a hand-written filter never loses its operator.
 */
export function operatorsForType(type: BaseColumnType, current?: Operator): Operator[] {
  const ops = [...OPS_BY_TYPE[type], ...FILE_OPS]
  if (current && !ops.includes(current)) ops.unshift(current)
  return ops
}

/** i18n keys (`basesToolbar.<key>`) for the ascending/descending labels of a column type. */
export interface SortLabelKeys { asc: string; desc: string }

const TEXT_LABELS: SortLabelKeys = { asc: 'dirAZ', desc: 'dirZA' }

/** Direction labels like Obsidian's: A → Z, 1 → 9, oldest first, unchecked first. */
export function sortLabelKeys(type: BaseColumnType): SortLabelKeys {
  switch (type) {
    case 'number': return { asc: 'dir19', desc: 'dir91' }
    case 'date': case 'time': return { asc: 'dirOldNew', desc: 'dirNewOld' }
    case 'checkbox': return { asc: 'dirUncheckedFirst', desc: 'dirCheckedFirst' }
    default: return TEXT_LABELS
  }
}
