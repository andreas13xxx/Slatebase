import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { BasesViewPicker } from './BasesViewPicker'
import { BasesView } from './BasesView'
import { installObsidianGlobals } from '../../plugins/compat/install-globals'
import { getActiveBasesController } from '../../state/activeBasesBridge'
import type { BaseView } from '@slatebase/shared-contracts'
import type { IApiClient } from '../../api'

installObsidianGlobals()

const views = [{ type: 'table', name: 'Alle' }, { type: 'kanban', name: 'Board' }, { type: 'list' }] as BaseView[]

describe('BasesViewPicker', () => {
  it('lists the views, marks the current one and selects with Enter', () => {
    const onSelect = vi.fn()
    render(<BasesViewPicker views={views} activeIndex={1} onSelect={onSelect} onClose={vi.fn()} />)
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    expect(options[1]!.textContent).toContain('Board')
    expect(options[1]!.textContent).toContain('aktuell')
    const list = screen.getByRole('listbox')
    fireEvent.keyDown(list, { key: 'ArrowDown' })
    fireEvent.keyDown(list, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith(2)
  })

  it('selects by click and closes with Escape', () => {
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(<BasesViewPicker views={views} activeIndex={0} onSelect={onSelect} onClose={onClose} />)
    fireEvent.click(screen.getAllByRole('option')[1]!)
    expect(onSelect).toHaveBeenCalledWith(1)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })

  it('opens from the Bases: Change view controller of an open base', async () => {
    const api = {
      queryBase: vi.fn().mockResolvedValue({ rows: [], total: 0 }),
      getPropertyTypes: vi.fn().mockResolvedValue({ entries: [] }),
    } as unknown as IApiClient
    const source = 'views:\n  - type: table\n    name: Alle\n  - type: list\n    name: Liste\n'
    render(<BasesView apiClient={api} vaultId="v1" source={source} readOnly={false} onOpenNote={() => {}} onSaveSource={() => {}} />)
    await screen.findByRole('toolbar')
    const { act } = await import('@testing-library/react')
    act(() => { expect(getActiveBasesController()?.pickView()).toBe(true) })
    expect(await screen.findByRole('dialog', { name: 'Ansicht wählen' })).toBeTruthy()
    fireEvent.click(screen.getAllByRole('option')[1]!)
    expect(screen.queryByRole('dialog', { name: 'Ansicht wählen' })).toBeNull()
  })
})
