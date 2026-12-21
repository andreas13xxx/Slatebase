/**
 * Shared types of the Bases toolbar and its panels.
 */

import { type BaseDocument, type BaseRow } from '@slatebase/shared-contracts'
import { type ColumnChoice } from './base-edit'

export type BasesMode = 'view' | 'source'
export type DocUpdate = (doc: BaseDocument) => BaseDocument

export interface PanelProps {
  doc: BaseDocument
  index: number
  columns: ColumnChoice[]
  /** Current rows — used only to infer a column's type icon. */
  rows: BaseRow[]
  disabled: boolean
  onChange: (update: DocUpdate) => void
}
