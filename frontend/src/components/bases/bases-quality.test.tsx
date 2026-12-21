/**
 * Quality fixes from the 2026-12 Bases review: keyboard use of the column dropdown, the source
 * view keeping unsaved edits, and quick search over the displayed properties.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import { ColumnDropdown } from './base-column-dropdown'
import { BasesSourceView } from './BasesSourceView'
import { filterRowsByText } from './base-row-search'

const doc: BaseDocument = { views: [] }
const rows: BaseRow[] = [{ path: 'a.md', fileName: 'a', values: { status: ['open'], secret: ['zebra'] } }]

describe('ColumnDropdown', () => {
  it('focuses an option on open, moves with the arrow keys and closes on Escape', () => {
    const columns = [{ id: 'status', label: 'Status' }, { id: 'secret', label: 'Secret' }] as never
    render(<ColumnDropdown doc={doc} rows={rows} columns={columns} value="" onChange={vi.fn()} label="Spalte" />)
    const button = screen.getByRole('button', { name: 'Spalte' })
    fireEvent.click(button)
    const options = screen.getAllByRole('option').map((o) => o.querySelector('button')!)
    expect(document.activeElement).toBe(options[0])
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(options[1])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(button)
  })
})

describe('BasesSourceView', () => {
  it('keeps unsaved edits when the file changes and offers to reload', () => {
    const { rerender } = render(<BasesSourceView source="views: []" readOnly={false} onApplySource={vi.fn()} />)
    const field = screen.getByRole('textbox')
    fireEvent.change(field, { target: { value: 'views: [] # mine' } })
    rerender(<BasesSourceView source="views: [] # theirs" readOnly={false} onApplySource={vi.fn()} />)
    expect((field as HTMLTextAreaElement).value).toBe('views: [] # mine')
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }))
    expect((field as HTMLTextAreaElement).value).toBe('views: [] # theirs')
  })

  it('does not save with Ctrl+S when read-only', () => {
    const onApply = vi.fn()
    render(<BasesSourceView source="views: []" readOnly onApplySource={onApply} />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 's', ctrlKey: true })
    expect(onApply).not.toHaveBeenCalled()
  })
})

describe('filterRowsByText', () => {
  it('searches the displayed properties only when they are given', () => {
    expect(filterRowsByText(rows, 'zebra')).toHaveLength(1)
    expect(filterRowsByText(rows, 'zebra', ['file.name', 'note.status'])).toHaveLength(0)
    expect(filterRowsByText(rows, 'open', ['file.name', 'note.status'])).toHaveLength(1)
  })
})
