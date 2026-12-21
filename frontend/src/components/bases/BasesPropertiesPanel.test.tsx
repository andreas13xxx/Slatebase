import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PropertiesPanel } from './BasesPropertiesPanel'
import type { BaseDocument } from '@slatebase/shared-contracts'
import type { DocUpdate } from './base-toolbar-types'

const doc = { views: [{ type: 'table', order: ['file.name', 'status', 'due'] }] } as unknown as BaseDocument
const columns = ['file.name', 'status', 'due'].map((id) => ({ id, label: id }))

function setup(disabled = false) {
  const onChange = vi.fn<(u: DocUpdate) => void>()
  render(<PropertiesPanel doc={doc} index={0} columns={columns} rows={[]} disabled={disabled} onChange={onChange} />)
  const order = () => onChange.mock.calls.at(-1)![0](doc).views[0]!.order
  const boxes = screen.getAllByRole('checkbox')
  return { onChange, order, boxes }
}

describe('PropertiesPanel — Alt+↑/↓', () => {
  it('moves the focused property up and down', () => {
    const { order, boxes } = setup()
    fireEvent.keyDown(boxes[1]!, { key: 'ArrowUp', altKey: true })
    expect(order()).toEqual(['status', 'file.name', 'due'])
    fireEvent.keyDown(boxes[1]!, { key: 'ArrowDown', altKey: true })
    expect(order()).toEqual(['file.name', 'due', 'status'])
  })
  it('does nothing at the ends, without Alt, or when disabled', () => {
    const { onChange, boxes } = setup()
    fireEvent.keyDown(boxes[0]!, { key: 'ArrowUp', altKey: true })
    fireEvent.keyDown(boxes[2]!, { key: 'ArrowDown', altKey: true })
    fireEvent.keyDown(boxes[1]!, { key: 'ArrowUp' })
    expect(onChange).not.toHaveBeenCalled()
  })
  it('is inert in a read-only base', () => {
    const { onChange, boxes } = setup(true)
    fireEvent.keyDown(boxes[1]!, { key: 'ArrowUp', altKey: true })
    expect(onChange).not.toHaveBeenCalled()
  })
})
