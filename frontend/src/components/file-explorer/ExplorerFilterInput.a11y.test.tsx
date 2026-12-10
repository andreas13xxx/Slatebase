import { describe, test, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { ExplorerFilterInput } from './ExplorerFilterInput'

describe('ExplorerFilterInput', () => {
  test('has no axe violations when empty', async () => {
    const { container } = render(<ExplorerFilterInput value="" onChange={vi.fn()} />)
    expect(await axe(container)).toHaveNoViolations()
  })

  test('has no axe violations with text and clear button', async () => {
    const { container } = render(<ExplorerFilterInput value="plan" onChange={vi.fn()} />)
    expect(await axe(container)).toHaveNoViolations()
  })

  test('reports typed text', () => {
    const onChange = vi.fn()
    render(<ExplorerFilterInput value="" onChange={onChange} />)
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'abc' } })
    expect(onChange).toHaveBeenCalledWith('abc')
  })

  test('Escape clears the text', () => {
    const onChange = vi.fn()
    render(<ExplorerFilterInput value="abc" onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(onChange).toHaveBeenCalledWith('')
  })

  test('Escape on empty text does nothing', () => {
    const onChange = vi.fn()
    render(<ExplorerFilterInput value="" onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' })
    expect(onChange).not.toHaveBeenCalled()
  })

  test('clear button empties the filter', () => {
    const onChange = vi.fn()
    render(<ExplorerFilterInput value="abc" onChange={onChange} />)
    fireEvent.click(screen.getByRole('button'))
    expect(onChange).toHaveBeenCalledWith('')
  })
})
