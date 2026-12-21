import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { BasesFilterEditor } from './BasesFilterEditor'
import type { BaseRow } from '@slatebase/shared-contracts'

const columns = [{ id: 'price', label: 'price' }, { id: 'title', label: 'title' }]
const rows = [{ path: 'a.md', fileName: 'a', values: { price: ['10'], title: ['Hello'] } }] as unknown as BaseRow[]

function operatorLabels(expression: string): string[] {
  render(
    <BasesFilterEditor root={{ and: [expression] }} doc={{ views: [] }} rows={rows} columns={columns} disabled={false} onChange={vi.fn()} />,
  )
  const select = screen.getByLabelText('Operator') as HTMLSelectElement
  return Array.from(select.options).map((o) => o.textContent ?? '')
}

describe('BasesFilterEditor — type-dependent operators', () => {
  it('offers ordering operators for a number column and no text matching', () => {
    const labels = operatorLabels('price > 3')
    expect(labels).toContain('≥')
    expect(labels).not.toContain('beginnt mit')
  })
  it('offers text matching for a text column and no ordering', () => {
    const labels = operatorLabels('title == "x"')
    expect(labels).toContain('beginnt mit')
    expect(labels).not.toContain('≥')
  })
})
