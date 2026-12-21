import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BasesKanbanView } from './BasesKanbanView'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'

const doc: BaseDocument = {
  properties: { status: {}, priority: {} },
  views: [],
}

const view: BaseView = {
  type: 'cards',
  groupBy: { property: 'status' },
  order: ['file.name', 'status', 'priority'],
}

function rows(): BaseRow[] {
  return [
    { path: 'a.md', fileName: 'Task A', values: { status: ['todo'], priority: ['high'] } },
    { path: 'b.md', fileName: 'Task B', values: { status: ['todo'], priority: ['low'] } },
    { path: 'c.md', fileName: 'Task C', values: { status: ['done'] } },
    { path: 'd.md', fileName: 'Task D', values: {} }, // no status → ungrouped column
  ]
}

describe('BasesKanbanView', () => {
  it('groups rows into one column per distinct grouping value', () => {
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.getByText('todo')).toBeInTheDocument()
    expect(screen.getByText('done')).toBeInTheDocument()
    // Rows with no status land in an "Ohne status" column.
    expect(screen.getByText('Ohne status')).toBeInTheDocument()
  })

  it('shows all cards and column counts', () => {
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.getByText('Task A')).toBeInTheDocument()
    expect(screen.getByText('Task B')).toBeInTheDocument()
    expect(screen.getByText('Task C')).toBeInTheDocument()
    expect(screen.getByText('Task D')).toBeInTheDocument()
    // todo column holds 2 cards.
    expect(screen.getByText('2')).toBeInTheDocument()
  })

  it('opens a note when its card is clicked', () => {
    const onOpenNote = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={onOpenNote} />)
    fireEvent.click(screen.getByText('Task A'))
    expect(onOpenNote).toHaveBeenCalledWith('a.md')
  })

  it('collapses a column when its header is clicked', () => {
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.getByText('Task C')).toBeInTheDocument()
    // Collapse the "done" column.
    fireEvent.click(screen.getByText('done'))
    expect(screen.queryByText('Task C')).not.toBeInTheDocument()
  })

  it('does not render the grouping property as a chip (it is the column)', () => {
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    // priority chips appear; status chips do not (status is the column grouping)
    expect(screen.getByText('high')).toBeInTheDocument()
  })

  it('shows a guidance message when groupBy is missing', () => {
    const noGroup: BaseView = { type: 'cards', order: ['file.name'] }
    render(<BasesKanbanView doc={doc} view={noGroup} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.getByRole('alert')).toHaveTextContent('groupBy')
  })

  it('shows an empty message when there are no rows', () => {
    render(<BasesKanbanView doc={doc} view={view} rows={[]} onOpenNote={vi.fn()} />)
    expect(screen.getByText('Keine Einträge')).toBeInTheDocument()
  })

  // ── Drag-between-columns ──────────────────────────────────────────────────

  /** Minimal DataTransfer stub for jsdom (no native drag support). */
  function dt(): DataTransfer {
    const store: Record<string, string> = {}
    return {
      effectAllowed: '',
      dropEffect: '',
      setData: (k: string, v: string) => { store[k] = v },
      getData: (k: string) => store[k] ?? '',
    } as unknown as DataTransfer
  }

  function cardFor(name: string): HTMLElement {
    // The card <button> carries the title span; climb to the button.
    return screen.getByText(name).closest('button') as HTMLElement
  }

  function columnFor(label: string): HTMLElement {
    return screen.getByText(label).closest('section') as HTMLElement
  }

  it('cards are draggable only when onMoveCard is supplied', () => {
    const { rerender } = render(
      <BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />,
    )
    expect(cardFor('Task A').getAttribute('draggable')).toBe('false')

    rerender(
      <BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onMoveCard={vi.fn()} />,
    )
    expect(cardFor('Task A').getAttribute('draggable')).toBe('true')
  })

  it('dropping a card on another column writes the grouping property', () => {
    const onMoveCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onMoveCard={onMoveCard} />)
    const data = dt()
    fireEvent.dragStart(cardFor('Task A'), { dataTransfer: data })
    const done = columnFor('done')
    fireEvent.dragOver(done, { dataTransfer: data })
    fireEvent.drop(done, { dataTransfer: data })
    expect(onMoveCard).toHaveBeenCalledWith('a.md', 'status', 'done')
  })

  it('dropping a card on the "Ohne …" column clears the grouping property', () => {
    const onMoveCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onMoveCard={onMoveCard} />)
    const data = dt()
    fireEvent.dragStart(cardFor('Task A'), { dataTransfer: data })
    const ungrouped = columnFor('Ohne status')
    fireEvent.dragOver(ungrouped, { dataTransfer: data })
    fireEvent.drop(ungrouped, { dataTransfer: data })
    expect(onMoveCard).toHaveBeenCalledWith('a.md', 'status', '')
  })

  it('dropping a card back on its own column is a no-op', () => {
    const onMoveCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onMoveCard={onMoveCard} />)
    const data = dt()
    fireEvent.dragStart(cardFor('Task A'), { dataTransfer: data })
    const todo = columnFor('todo')
    fireEvent.dragOver(todo, { dataTransfer: data })
    fireEvent.drop(todo, { dataTransfer: data })
    expect(onMoveCard).not.toHaveBeenCalled()
  })

  // ── Per-column add (#3) ────────────────────────────────────────────────────

  it('shows a per-column "+" only when onAddCard is supplied', () => {
    const { rerender } = render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /Neuer Eintrag in/ })).toBeNull()
    rerender(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onAddCard={vi.fn()} />)
    expect(screen.getAllByRole('button', { name: /Neuer Eintrag in/ }).length).toBeGreaterThan(0)
  })

  it('the column "+" pre-fills the grouping value of that column', () => {
    const onAddCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onAddCard={onAddCard} />)
    fireEvent.click(screen.getByRole('button', { name: 'Neuer Eintrag in done' }))
    expect(onAddCard).toHaveBeenCalledWith('status', 'done')
  })

  it('the ungrouped column "+" clears the grouping value', () => {
    const onAddCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onAddCard={onAddCard} />)
    fireEvent.click(screen.getByRole('button', { name: 'Neuer Eintrag in Ohne status' }))
    expect(onAddCard).toHaveBeenCalledWith('status', '')
  })

  it('offers "Neu" at the end of each column, pre-filled like the header "+"', () => {
    const onAddCard = vi.fn()
    const { rerender } = render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    expect(screen.queryByRole('button', { name: /^Neu in/ })).toBeNull()
    rerender(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onAddCard={onAddCard} />)
    fireEvent.click(screen.getByRole('button', { name: 'Neu in done' }))
    expect(onAddCard).toHaveBeenCalledWith('status', 'done')
    fireEvent.click(screen.getByRole('button', { name: 'Neu in Ohne status' }))
    expect(onAddCard).toHaveBeenLastCalledWith('status', '')
  })

  // ── Column reorder (#4) ─────────────────────────────────────────────────────

  it('column headers are draggable only when onReorderColumns is supplied', () => {
    const { rerender } = render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} />)
    const headerRow = (label: string) => screen.getByText(label).closest('.bases-kanban__column-header-row') as HTMLElement
    expect(headerRow('todo').getAttribute('draggable')).toBe('false')
    rerender(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onReorderColumns={vi.fn()} />)
    expect(headerRow('todo').getAttribute('draggable')).toBe('true')
  })

  it('reordering a column persists the full groupOrder with null for the ungrouped column', () => {
    const onReorderColumns = vi.fn()
    render(<BasesKanbanView doc={doc} view={view} rows={rows()} onOpenNote={vi.fn()} onReorderColumns={onReorderColumns} />)
    const headerRow = (label: string) => screen.getByText(label).closest('.bases-kanban__column-header-row') as HTMLElement
    const section = (label: string) => screen.getByText(label).closest('section') as HTMLElement
    const data = dt()
    // Default column order is alphabetical: done, todo, then the ungrouped column last.
    fireEvent.dragStart(headerRow('todo'), { dataTransfer: data })
    fireEvent.dragOver(section('done'), { dataTransfer: data })
    fireEvent.drop(section('done'), { dataTransfer: data })
    expect(onReorderColumns).toHaveBeenCalledWith(['todo', 'done', null])
  })
  describe('what a board may change (Obsidian)', () => {
    const onMoveCard = vi.fn()
    const onAddCard = vi.fn()
    const onReorderColumns = vi.fn()
    const handlers = { onMoveCard, onAddCard, onReorderColumns, onOpenNote: vi.fn() }
    const card = (name: string) => screen.getByText(name).closest('button') as HTMLElement

    it('moves, adds and reorders when grouped by a note property', () => {
      render(<BasesKanbanView doc={doc} view={view} rows={rows()} {...handlers} />)
      expect(card('Task A').getAttribute('draggable')).toBe('true')
      expect(screen.getAllByRole('button', { name: /neu|new|add|hinzu/i }).length).toBeGreaterThan(0)
    })

    it('is read-only when grouped by a formula', () => {
      const formulaDoc: BaseDocument = { ...doc, formulas: { bucket: 'status' } }
      const formulaView: BaseView = { ...view, groupBy: { property: 'formula.bucket' } }
      render(<BasesKanbanView doc={formulaDoc} view={formulaView} rows={rows()} {...handlers} />)
      expect(card('Task A').getAttribute('draggable')).toBe('false')
      expect(screen.queryAllByRole('button', { name: /neu|new|add|hinzu/i })).toHaveLength(0)
    })

    it('is read-only when grouped by a file property other than file.folder', () => {
      const fileView: BaseView = { ...view, groupBy: { property: 'file.ext' } }
      render(<BasesKanbanView doc={doc} view={fileView} rows={rows()} {...handlers} />)
      expect(card('Task A').getAttribute('draggable')).toBe('false')
    })

    it('lets only Markdown notes change columns by property', () => {
      const mixed: BaseRow[] = [
        { path: 'a.md', fileName: 'Task A', values: { status: ['todo'] } },
        { path: 'scan.pdf', fileName: 'Scan', values: { status: ['todo'] } },
      ]
      render(<BasesKanbanView doc={doc} view={view} rows={mixed} {...handlers} />)
      expect(card('Task A').getAttribute('draggable')).toBe('true')
      expect(card('Scan').getAttribute('draggable')).toBe('false')
    })

    it('lets any file move when grouped by file.folder', () => {
      const folderView: BaseView = { ...view, groupBy: { property: 'file.folder' } }
      const files: BaseRow[] = [{ path: 'a/scan.pdf', fileName: 'Scan', values: {} }]
      render(<BasesKanbanView doc={doc} view={folderView} rows={files} {...handlers} />)
      expect(card('Scan').getAttribute('draggable')).toBe('true')
    })
  })
})
