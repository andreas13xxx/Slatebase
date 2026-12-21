/**
 * Column-type icon for Bases headers and pickers, so a glance tells number from
 * date from formula. Kept in its own module (not a component file) so the
 * component files stay single-export for react-refresh.
 *
 * The type is inferred the same way a cell is edited: a formula column wins,
 * then a `file.*` field's known kind, then the declared/observed value shape.
 */

import type { ReactNode } from 'react'
import {
  Hash, Calendar, CheckSquare, List, Type, FunctionSquare, Link2, Tag, Clock, FileText,
} from 'lucide-react'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import { columnType, type BaseColumnType } from './base-column-type'
import { translateNow } from '../../i18n'

const ICONS: Record<BaseColumnType, typeof Hash> = {
  formula: FunctionSquare,
  number: Hash,
  date: Calendar,
  time: Clock,
  checkbox: CheckSquare,
  list: List,
  tags: Tag,
  link: Link2,
  file: FileText,
  text: Type,
}



/** A small type icon for a column, labelled for screen readers. */
export function ColumnTypeIcon({ doc, col, rows }: { doc: BaseDocument; col: string; rows: BaseRow[] }): ReactNode {
  const type = columnType(doc, col, rows)
  const Icon = ICONS[type]
  return <Icon className="bases-col-type-icon" role="img" aria-label={translateNow(`basesUi.colType_${type}` as 'basesUi.colType_text')} />
}
