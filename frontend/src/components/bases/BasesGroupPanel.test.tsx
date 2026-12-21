import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { GroupPanel } from './BasesGroupPanel'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import type { DocUpdate } from './base-toolbar-types'

const rows = [
  { path: 'a.md', fileName: 'a', values: { status: ['todo'] } },
  { path: 'b.md', fileName: 'b', values: { status: ['done'] } },
  { path: 'c.md', fileName: 'c', values: { status: ['todo'] } },
] as unknown as BaseRow[]

function setup(view: Record<string, unknown>) {
  const doc = { views: [{ type: 'cards', ...view }] } as unknown as BaseDocument
  const onChange = vi.fn<(u: DocUpdate) => void>()
  render(<GroupPanel doc={doc} index={0} columns={[{ id: 'status', label: 'status' }]} rows={rows} disabled={false} onChange={onChange} />)
  const apply = () => onChange.mock.calls.at(-1)![0](doc).views[0]!
  return { onChange, apply }
}

describe('GroupPanel — manual order and show/hide all', () => {
  it('"Manuell" freezes the current order as groupOrder', () => {
    const { apply } = setup({ groupBy: { property: 'status', direction: 'ASC' } })
    fireEvent.change(screen.getByLabelText('Gruppenreihenfolge'), { target: { value: 'MANUAL' } })
    expect(apply().groupOrder).toEqual(['done', 'todo'])
  })

  it('shows "Manuell" while a groupOrder is set, and ascending/descending drops it again', () => {
    const { apply } = setup({ groupBy: { property: 'status', direction: 'ASC' }, groupOrder: ['todo', 'done'] })
    const select = screen.getByLabelText('Gruppenreihenfolge') as HTMLSelectElement
    expect(select.value).toBe('MANUAL')
    fireEvent.change(select, { target: { value: 'DESC' } })
    const view = apply()
    expect(view.groupOrder).toBeUndefined()
    expect(view.groupBy?.direction).toBe('DESC')
  })

  it('"Alle ausblenden" writes an empty list and "Alle anzeigen" lists every group', () => {
    const hide = setup({ groupBy: { property: 'status', direction: 'ASC' } })
    fireEvent.click(screen.getByRole('button', { name: 'Alle ausblenden' }))
    expect(hide.apply().groupOrder).toEqual([])
  })

  it('"Alle anzeigen" re-adds hidden groups', () => {
    const { apply } = setup({ groupBy: { property: 'status', direction: 'ASC' }, groupOrder: ['todo'] })
    fireEvent.click(screen.getByRole('button', { name: 'Alle anzeigen' }))
    expect(apply().groupOrder).toEqual(['todo', 'done'])
  })
})
