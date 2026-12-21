import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BasesTableView } from './BasesTableView'
import { typedLike } from './base-cell-type'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'

const doc: BaseDocument = { views: [] }
// Obsidian writes frontmatter columns with the `note.` prefix; rows hold them under the bare key.
const view: BaseView = { type: 'table', order: ['file.name', 'note.status'] }
const rows: BaseRow[] = [{ path: 'a.md', fileName: 'a', values: { status: ['open'] } }]

describe('BasesTableView (review fixes)', () => {
  it('shows a note.-prefixed column and commits under the bare frontmatter key', () => {
    const onCommitCell = vi.fn()
    render(<BasesTableView doc={doc} view={view} rows={rows} onOpenNote={() => {}} onCommitCell={onCommitCell} />)
    fireEvent.click(screen.getByText('open'))
    const input = screen.getByDisplayValue('open')
    fireEvent.change(input, { target: { value: 'done' } })
    fireEvent.blur(input)
    expect(onCommitCell).toHaveBeenCalledWith('a.md', 'status', ['done'])
  })

  it('renders read-only cells and non-sorting headers without the handlers', () => {
    render(<BasesTableView doc={doc} view={view} rows={rows} onOpenNote={() => {}} readOnly />)
    fireEvent.click(screen.getByText('open'))
    expect(screen.queryByDisplayValue('open')).toBeNull()
    const header = screen.getAllByRole('button').find((b) => b.className.includes('bases-table__header-btn'))
    expect(header?.getAttribute('aria-disabled')).toBe('true')
  })
})

describe('typedLike', () => {
  it('keeps the YAML type the note had', () => {
    expect(typedLike(3, '4')).toBe(4)
    expect(typedLike(true, 'false')).toBe(false)
    expect(typedLike('x', '4')).toBe('4')
    expect(typedLike(undefined, '4')).toBe(4)
    expect(typedLike(undefined, '007')).toBe('007')
    expect(typedLike(3, 'abc')).toBe('abc')
  })
})
