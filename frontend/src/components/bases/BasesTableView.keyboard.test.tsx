import { describe, it, expect, vi } from 'vitest'
import { render, fireEvent, createEvent } from '@testing-library/react'
import { BasesTableView } from './BasesTableView'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'

const doc: BaseDocument = { views: [] }
const view: BaseView = { type: 'table', order: ['file.name', 'status', 'note'] }
const rows: BaseRow[] = [
  { path: 'a.md', fileName: 'a', values: { status: ['open'], note: ['x'] } },
  { path: 'b.md', fileName: 'b', values: { status: ['done'], note: ['y'] } },
  { path: 'c.md', fileName: 'c', values: { status: ['open'], note: ['z'] } },
]

function setup(extra: Partial<Parameters<typeof BasesTableView>[0]> = {}) {
  const onOpenNote = vi.fn()
  const onCommitCell = vi.fn()
  const utils = render(
    <BasesTableView doc={doc} view={view} rows={rows} vaultId="v1" onOpenNote={onOpenNote} onCommitCell={onCommitCell} {...extra} />,
  )
  const cell = (r: number, c: number) => utils.container.querySelectorAll('tr.bases-table__row')[r]!.querySelectorAll('td')[c] as HTMLElement
  return { ...utils, cell, onOpenNote, onCommitCell }
}

describe('BasesTableView — cell keyboard navigation', () => {
  it('moves between cells with the arrow keys and stops at the edges', () => {
    const { cell } = setup()
    cell(0, 1).focus()
    fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cell(1, 1))
    fireEvent.keyDown(cell(1, 1), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cell(1, 2))
    fireEvent.keyDown(cell(1, 2), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cell(1, 2))
    fireEvent.keyDown(cell(1, 2), { key: 'ArrowUp' })
    fireEvent.keyDown(cell(0, 2), { key: 'ArrowUp' })
    expect(document.activeElement).toBe(cell(0, 2))
  })

  it('jumps with Home, End and Ctrl+Home / Ctrl+End', () => {
    const { cell } = setup()
    cell(1, 1).focus()
    fireEvent.keyDown(cell(1, 1), { key: 'End' })
    expect(document.activeElement).toBe(cell(1, 2))
    fireEvent.keyDown(cell(1, 2), { key: 'Home' })
    expect(document.activeElement).toBe(cell(1, 0))
    fireEvent.keyDown(cell(1, 0), { key: 'End', ctrlKey: true })
    expect(document.activeElement).toBe(cell(2, 2))
    fireEvent.keyDown(cell(2, 2), { key: 'Home', ctrlKey: true })
    expect(document.activeElement).toBe(cell(0, 0))
  })

  it('navigates from the note link of the first column', () => {
    const { cell } = setup()
    const link = cell(0, 0).querySelector('button') as HTMLElement
    link.focus()
    fireEvent.keyDown(link, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cell(1, 0))
  })

  it('Enter on the first column opens the note', () => {
    const { cell, onOpenNote } = setup()
    cell(1, 0).focus()
    fireEvent.keyDown(cell(1, 0), { key: 'Enter' })
    expect(onOpenNote).toHaveBeenCalledWith('b.md')
  })

  it('Enter focuses the editor of an editable cell, Escape returns to the cell', () => {
    const { cell } = setup()
    cell(0, 1).focus()
    fireEvent.keyDown(cell(0, 1), { key: 'Enter' })
    const input = cell(0, 1).querySelector('input') as HTMLElement
    expect(document.activeElement).toBe(input)
    // Arrow keys belong to the editor while typing.
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(input)
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(document.activeElement).toBe(cell(0, 1))
  })

  it('copies the focused cell with Ctrl+C', () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { cell } = setup()
    cell(1, 0).focus()
    fireEvent.keyDown(cell(1, 0), { key: 'c', ctrlKey: true })
    expect(writeText).toHaveBeenCalledWith('b')
  })

  it('skips group headers when moving down', () => {
    const grouped: BaseView = { ...view, groupBy: { property: 'status' } }
    const { container } = render(
      <BasesTableView doc={doc} view={grouped} rows={rows} vaultId="v1" onOpenNote={vi.fn()} />,
    )
    const data = container.querySelectorAll('tr.bases-table__row')
    const last = data[0]!.querySelectorAll('td')[1] as HTMLElement
    last.focus()
    fireEvent.keyDown(last, { key: 'ArrowDown' })
    expect((document.activeElement as HTMLElement).closest('tr')?.className).toContain('bases-table__row')
    expect(document.activeElement).not.toBe(last)
  })

  it('Delete clears an editable cell, but not the note link or when read-only', () => {
    const { cell, onCommitCell } = setup()
    cell(1, 1).focus()
    fireEvent.keyDown(cell(1, 1), { key: 'Delete' })
    expect(onCommitCell).toHaveBeenCalledWith('b.md', 'status', [])
    fireEvent.keyDown(cell(1, 0), { key: 'Backspace' })
    expect(onCommitCell).toHaveBeenCalledTimes(1)
  })

  it('does not edit in a read-only table', () => {
    const { cell, onCommitCell } = setup({ readOnly: true })
    cell(1, 1).focus()
    fireEvent.keyDown(cell(1, 1), { key: 'Delete' })
    expect(onCommitCell).not.toHaveBeenCalled()
  })

  it('pastes text into the focused cell', () => {
    const { cell, onCommitCell } = setup()
    const target = cell(0, 1)
    target.focus()
    const ev = createEvent.paste(target, { clipboardData: { getData: () => 'in progress\n' } })
    fireEvent(target, ev)
    expect(onCommitCell).toHaveBeenCalledWith('a.md', 'status', ['in progress'])
  })

  describe('cell range selection', () => {
    const selected = (container: HTMLElement) =>
      Array.from(container.querySelectorAll('td[data-selected]')).map((td) => td.textContent)

    it('extends with Shift+arrows and ends with a plain arrow or Escape', () => {
      const { cell, container } = setup()
      cell(0, 1).focus()
      fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown', shiftKey: true })
      fireEvent.keyDown(cell(1, 1), { key: 'ArrowRight', shiftKey: true })
      expect(selected(container)).toEqual(['open', 'x', 'done', 'y'])
      fireEvent.keyDown(cell(1, 2), { key: 'Escape' })
      expect(selected(container)).toEqual([])
      fireEvent.keyDown(cell(1, 2), { key: 'ArrowDown', shiftKey: true })
      expect(selected(container).length).toBe(2)
      fireEvent.keyDown(cell(2, 2), { key: 'ArrowUp' })
      expect(selected(container)).toEqual([])
    })

    it('extends with Shift+click and selects everything with Ctrl+A', () => {
      const { cell, container } = setup()
      cell(0, 1).focus()
      fireEvent.click(cell(2, 2), { shiftKey: true })
      expect(selected(container).length).toBe(6)
      fireEvent.click(cell(0, 0))
      expect(selected(container)).toEqual([])
      fireEvent.keyDown(cell(0, 0), { key: 'a', ctrlKey: true })
      expect(selected(container).length).toBe(9)
    })

    it('copies the selection as tab-separated text', () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      const { cell } = setup()
      cell(0, 1).focus()
      fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown', shiftKey: true })
      fireEvent.keyDown(cell(1, 1), { key: 'ArrowRight', shiftKey: true })
      fireEvent.keyDown(cell(1, 2), { key: 'c', ctrlKey: true })
      expect(writeText).toHaveBeenCalledWith('open\tx\ndone\ty')
    })

    it('clears every editable cell of the selection', () => {
      const { cell, onCommitCell } = setup()
      cell(0, 1).focus()
      fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown', shiftKey: true })
      fireEvent.keyDown(cell(1, 1), { key: 'Delete' })
      expect(onCommitCell.mock.calls).toEqual([['a.md', 'status', []], ['b.md', 'status', []]])
    })

    it('pastes one value into all selected cells', () => {
      const { cell, onCommitCell } = setup()
      cell(0, 1).focus()
      fireEvent.keyDown(cell(0, 1), { key: 'ArrowDown', shiftKey: true })
      fireEvent(cell(1, 1), createEvent.paste(cell(1, 1), { clipboardData: { getData: () => 'blocked' } }))
      expect(onCommitCell.mock.calls).toEqual([['a.md', 'status', ['blocked']], ['b.md', 'status', ['blocked']]])
    })

    it('pastes a tab/line block cell by cell from the focused cell and clips at the edge', () => {
      const { cell, onCommitCell } = setup()
      cell(1, 1).focus()
      fireEvent(cell(1, 1), createEvent.paste(cell(1, 1), { clipboardData: { getData: () => 'p\tq\nr\ts\nt\tu\n' } }))
      expect(onCommitCell.mock.calls).toEqual([
        ['b.md', 'status', ['p']], ['b.md', 'note', ['q']], ['c.md', 'status', ['r']], ['c.md', 'note', ['s']],
      ])
    })

    it('selects a rectangle by dragging the mouse across cells', () => {
      const { cell, container } = setup()
      fireEvent.pointerDown(cell(0, 1), { pointerType: 'mouse', button: 0, buttons: 1 })
      fireEvent.pointerOver(cell(1, 2), { pointerType: 'mouse', buttons: 1 })
      expect(selected(container)).toEqual(['open', 'x', 'done', 'y'])
      expect(document.activeElement).toBe(cell(1, 2))
      fireEvent.pointerUp(cell(1, 2), { pointerType: 'mouse' })
      // After the drag the moves no longer change it; the selection stays for Ctrl+C / Delete.
      fireEvent.pointerOver(cell(2, 2), { pointerType: 'mouse', buttons: 0 })
      expect(selected(container).length).toBe(4)
    })

    it('ignores touch, a non-primary button and a press inside a text editor', () => {
      const { cell, container } = setup()
      fireEvent.pointerDown(cell(0, 1), { pointerType: 'touch', button: 0, buttons: 1 })
      fireEvent.pointerOver(cell(1, 2), { pointerType: 'touch', buttons: 1 })
      fireEvent.pointerDown(cell(0, 1), { pointerType: 'mouse', button: 2, buttons: 2 })
      fireEvent.pointerOver(cell(1, 2), { pointerType: 'mouse', buttons: 2 })
      cell(0, 1).focus()
      fireEvent.keyDown(cell(0, 1), { key: 'Enter' })
      const input = cell(0, 1).querySelector('input') as HTMLElement
      fireEvent.pointerDown(input, { pointerType: 'mouse', button: 0, buttons: 1 })
      fireEvent.pointerOver(cell(1, 2), { pointerType: 'mouse', buttons: 1 })
      expect(selected(container)).toEqual([])
    })

    it('ends the drag when the button was released outside the table', () => {
      const { cell, container } = setup()
      fireEvent.pointerDown(cell(0, 1), { pointerType: 'mouse', button: 0, buttons: 1 })
      fireEvent.pointerOver(cell(2, 2), { pointerType: 'mouse', buttons: 0 })
      fireEvent.pointerOver(cell(1, 2), { pointerType: 'mouse', buttons: 1 })
      expect(selected(container)).toEqual([])
    })
  })
})
