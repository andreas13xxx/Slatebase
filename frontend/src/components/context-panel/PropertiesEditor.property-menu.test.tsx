import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PropertiesEditor } from './PropertiesEditor'
import { setActiveWorkspaceShim } from '../../plugins/compat/active-workspace-shim'
import type { WorkspaceShim } from '../../plugins/compat/shims/workspace-shim'
import type { Menu } from '../../plugins/compat/menu'

function renderEditor() {
  return render(
    <PropertiesEditor
      data={{ title: 'Hello' }}
      parseError={null}
      rawFrontmatter={null}
      typeRegistry={null}
      onCommit={vi.fn()}
      onAddProperty={vi.fn()}
      onDeleteProperty={vi.fn()}
      onRenameProperty={vi.fn()}
      onTypeChange={vi.fn()}
    />,
  )
}

describe('PropertiesEditor: property-menu event (Obsidian 1.16)', () => {
  afterEach(() => setActiveWorkspaceShim(null))

  it('fires property-menu with the property name and source, and shows plugin items', () => {
    const trigger = vi.fn((_event: string, menu: Menu) => {
      menu.addItem((item) => item.setTitle('Plugin action').onClick(() => {}))
    })
    setActiveWorkspaceShim({ trigger } as unknown as WorkspaceShim)
    renderEditor()
    fireEvent.contextMenu(screen.getByRole('button', { name: 'title' }))
    expect(trigger).toHaveBeenCalledWith('property-menu', expect.anything(), ['title'], 'property-editor')
    expect(screen.getByText('Plugin action')).toBeInTheDocument()
  })

  it('shows the built-in items even when no plugin adds one (Obsidian 1.16)', () => {
    setActiveWorkspaceShim({ trigger: vi.fn() } as unknown as WorkspaceShim)
    renderEditor()
    const notPrevented = fireEvent.contextMenu(screen.getByRole('button', { name: 'title' }))
    expect(notPrevented).toBe(false)
    expect(screen.getByText('Entfernen')).toBeInTheDocument()
    expect(screen.getByText('Eigenschaftstyp')).toBeInTheDocument()
    expect(screen.getByText('In Eigenschaftenliste anzeigen')).toBeInTheDocument()
  })
})

describe('PropertiesEditor: bulk actions (Obsidian 1.16)', () => {
  afterEach(() => setActiveWorkspaceShim(null))

  function renderTwo(overrides: Partial<{ onDeleteProperties: (keys: string[]) => void; onTypeChange: () => void }> = {}) {
    const props = {
      onDeleteProperty: vi.fn(),
      onDeleteProperties: vi.fn(),
      onTypeChange: vi.fn(),
      ...overrides,
    }
    render(
      <PropertiesEditor
        data={{ title: 'Hello', status: 'open', due: '2026-01-01' }}
        parseError={null}
        rawFrontmatter={null}
        typeRegistry={null}
        onCommit={vi.fn()}
        onAddProperty={vi.fn()}
        onDeleteProperty={props.onDeleteProperty}
        onDeleteProperties={props.onDeleteProperties}
        onRenameProperty={vi.fn()}
        onTypeChange={props.onTypeChange}
      />,
    )
    return props
  }

  it('Ctrl-click selects several properties and "Remove" deletes them at once', () => {
    const props = renderTwo()
    fireEvent.click(screen.getByRole('button', { name: 'title' }), { ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'due' }), { ctrlKey: true })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'due' }))
    fireEvent.click(screen.getByText('Entfernen'))
    expect(props.onDeleteProperties).toHaveBeenCalledWith(['title', 'due'])
    expect(props.onDeleteProperty).not.toHaveBeenCalled()
  })

  it('Shift-click selects a range', () => {
    const props = renderTwo()
    fireEvent.click(screen.getByRole('button', { name: 'title' }), { ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'due' }), { shiftKey: true })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'status' }))
    fireEvent.click(screen.getByText('Entfernen'))
    expect(props.onDeleteProperties).toHaveBeenCalledWith(['title', 'status', 'due'])
  })

  it('a menu on an unselected property acts on that property alone', () => {
    const props = renderTwo()
    fireEvent.click(screen.getByRole('button', { name: 'title' }), { ctrlKey: true })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'status' }))
    fireEvent.click(screen.getByText('Entfernen'))
    expect(props.onDeleteProperty).toHaveBeenCalledWith('status')
    expect(props.onDeleteProperties).not.toHaveBeenCalled()
  })

  it('"Property type" changes the type of every selected property', () => {
    const props = renderTwo()
    fireEvent.click(screen.getByRole('button', { name: 'title' }), { ctrlKey: true })
    fireEvent.click(screen.getByRole('button', { name: 'status' }), { ctrlKey: true })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'title' }))
    fireEvent.click(screen.getByText('Eigenschaftstyp'))
    fireEvent.click(screen.getByText('Zahl'))
    expect(props.onTypeChange).toHaveBeenCalledWith('title', 'number')
    expect(props.onTypeChange).toHaveBeenCalledWith('status', 'number')
  })

  it('"Reveal in property list" asks the app to show the property', () => {
    renderTwo()
    const listener = vi.fn()
    window.addEventListener('slatebase:reveal-property', listener)
    fireEvent.contextMenu(screen.getByRole('button', { name: 'status' }))
    fireEvent.click(screen.getByText('In Eigenschaftenliste anzeigen'))
    window.removeEventListener('slatebase:reveal-property', listener)
    expect(listener).toHaveBeenCalledTimes(1)
    expect((listener.mock.calls[0]![0] as CustomEvent).detail).toBe('status')
  })
})
