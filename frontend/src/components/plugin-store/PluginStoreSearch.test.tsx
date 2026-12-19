import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { PluginStoreSearch } from './PluginStoreSearch'
import type { PluginStoreSearchProps } from './PluginStoreSearch'

function createProps(overrides: Partial<PluginStoreSearchProps> = {}): PluginStoreSearchProps {
  return {
    searchQuery: '',
    onSearchChange: vi.fn(),
    showCompatibleOnly: false,
    onCompatibleChange: vi.fn(),
    showNotInstalled: false,
    onNotInstalledChange: vi.fn(),
    selectedCategory: '',
    onCategoryChange: vi.fn(),
    categories: [],
    totalCount: 10,
    filteredCount: 10,
    sortField: 'downloads',
    onSortFieldChange: vi.fn(),
    sortDirection: 'desc',
    onSortDirectionChange: vi.fn(),
    ...overrides,
  }
}

describe('PluginStoreSearch clear button', () => {
  it('is hidden while the field is empty', () => {
    render(<PluginStoreSearch {...createProps()} />)
    expect(screen.queryByRole('button', { name: 'Suche leeren' })).toBeNull()
  })

  it('clears the field and notifies the parent immediately', () => {
    const onSearchChange = vi.fn()
    render(<PluginStoreSearch {...createProps({ searchQuery: 'kanban', onSearchChange })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }))
    expect(onSearchChange).toHaveBeenCalledWith('')
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('')
  })
})

describe('PluginStoreSearch typing', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps letters typed after the debounce fired when the parent echoes the older query', () => {
    vi.useFakeTimers()
    const onSearchChange = vi.fn()
    const { rerender } = render(<PluginStoreSearch {...createProps({ onSearchChange })} />)
    const input = screen.getByRole('textbox') as HTMLInputElement

    fireEvent.change(input, { target: { value: 'ka' } })
    act(() => { vi.advanceTimersByTime(250) })
    expect(onSearchChange).toHaveBeenCalledWith('ka')

    // The user types on before the parent's (slow) re-render arrives with the older value.
    fireEvent.change(input, { target: { value: 'kan' } })
    rerender(<PluginStoreSearch {...createProps({ onSearchChange, searchQuery: 'ka' })} />)

    expect(input.value).toBe('kan')
  })

  it('takes over a query the parent changes by itself', () => {
    const { rerender } = render(<PluginStoreSearch {...createProps({ searchQuery: 'kanban' })} />)
    rerender(<PluginStoreSearch {...createProps({ searchQuery: '' })} />)
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('')
  })
})
