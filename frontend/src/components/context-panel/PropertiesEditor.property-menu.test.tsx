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

  it('leaves the browser menu alone when no plugin adds an item', () => {
    setActiveWorkspaceShim({ trigger: vi.fn() } as unknown as WorkspaceShim)
    renderEditor()
    const notPrevented = fireEvent.contextMenu(screen.getByRole('button', { name: 'title' }))
    expect(notPrevented).toBe(true)
  })
})
