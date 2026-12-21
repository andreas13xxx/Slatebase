/**
 * Obsidian features added after the 2026-12 Bases review: export of every view type, Kanban
 * grouping/formula chips/keyboard move, per-group summaries, formula editing, new base names.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'
import { viewToMatrix } from './base-export'
import { setFormula } from './base-edit'
import { freeBaseName, findFolder } from './base-create'
import { BasesKanbanView } from './BasesKanbanView'
import { BasesTableView } from './BasesTableView'
import type { DirectoryTree } from '../../types'

const rows: BaseRow[] = [
  { path: 'a.md', fileName: 'a', values: { status: ['todo'], n: ['2'] } },
  { path: 'b.md', fileName: 'b', values: { status: ['done'], n: ['3'] } },
  { path: 'c.md', fileName: 'c', values: { status: ['todo'], n: ['4'] } },
]

describe('viewToMatrix', () => {
  it('exports the view columns with formulas evaluated, for any view type', () => {
    const doc: BaseDocument = { formulas: { dbl: 'n * 2' }, properties: { status: { displayName: 'Status' } }, views: [] }
    const view: BaseView = { type: 'list', order: ['file.name', 'note.status', 'formula.dbl'] }
    expect(viewToMatrix(doc, view, rows.slice(0, 1))).toEqual([['Name', 'Status', 'dbl'], ['a', 'todo', '4']])
  })
})

describe('setFormula', () => {
  it('replaces an expression and ignores an empty one', () => {
    const doc: BaseDocument = { formulas: { f: '1' }, views: [] }
    expect(setFormula(doc, 'f', ' 2 ').formulas).toEqual({ f: '2' })
    expect(setFormula(doc, 'f', '  ')).toBe(doc)
    expect(setFormula(doc, 'g', '2')).toBe(doc)
  })
})

describe('freeBaseName', () => {
  it('picks the first free name in the folder', () => {
    const tree: DirectoryTree = { name: '', path: '', type: 'directory', children: [
      { name: 'Projekte', path: 'Projekte', type: 'directory', children: [{ name: 'Neue Base.base', path: 'Projekte/Neue Base.base', type: 'file' }] },
    ] } as DirectoryTree
    expect(freeBaseName(findFolder(tree, 'Projekte'), 'Neue Base')).toBe('Neue Base 2.base')
    expect(freeBaseName(findFolder(tree, ''), 'Neue Base')).toBe('Neue Base.base')
  })
})

describe('BasesKanbanView', () => {
  const doc: BaseDocument = { formulas: { dbl: 'n * 2' }, views: [] }

  it('groups like the table: groupBy.direction, and groupOrder lists the columns to show', () => {
    const { container, rerender } = render(
      <BasesKanbanView doc={doc} view={{ type: 'kanban', groupBy: { property: 'status', direction: 'DESC' } }} rows={rows} onOpenNote={() => {}} />,
    )
    const titles = () => Array.from(container.querySelectorAll('.bases-kanban__column-title')).map((e) => e.textContent)
    expect(titles()).toEqual(['todo', 'done'])
    rerender(<BasesKanbanView doc={doc} view={{ type: 'kanban', groupBy: { property: 'status' }, groupOrder: ['done'] }} rows={rows} onOpenNote={() => {}} />)
    expect(titles()).toEqual(['done'])
  })

  it('shows formula chips', () => {
    render(<BasesKanbanView doc={doc} view={{ type: 'kanban', groupBy: { property: 'status' }, order: ['file.name', 'formula.dbl'] }} rows={rows.slice(0, 1)} onOpenNote={() => {}} />)
    expect(screen.getByText('4')).toBeTruthy()
  })

  it('moves a card to another column from its context menu', () => {
    const onMoveCard = vi.fn()
    render(<BasesKanbanView doc={doc} view={{ type: 'kanban', groupBy: { property: 'status' } }} rows={rows} vaultId="v" onOpenNote={() => {}} onMoveCard={onMoveCard} />)
    fireEvent.contextMenu(screen.getByText('a'))
    fireEvent.click(screen.getByText('In Spalte verschieben'))
    const menus = screen.getAllByRole('menu')
    fireEvent.click(within(menus[menus.length - 1]!).getByText('done'))
    expect(onMoveCard).toHaveBeenCalledWith('a.md', 'status', 'done')
  })
})

describe('BasesTableView summaries', () => {
  it('shows a summary row under each group as well as under the table', () => {
    const doc: BaseDocument = { views: [] }
    const view: BaseView = { type: 'table', order: ['file.name', 'n'], groupBy: { property: 'status' }, summaries: { n: 'Sum' } }
    const { container } = render(<BasesTableView doc={doc} view={view} rows={rows} onOpenNote={() => {}} readOnly />)
    const sums = Array.from(container.querySelectorAll('.bases-table__summary-value')).map((e) => e.textContent)
    expect(sums).toEqual(['3', '6', '9'])
  })
})
