import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import React from 'react'
import { FileExplorer } from './FileExplorer'
import { AppContext, initialState } from '../state'
import { TabProvider } from '../state/tabContext'
import { clear as clearWorkspaceStore } from '../state/workspaceStore'
import type { AppState, DirectoryTree, VaultInfo } from '../types'
import type { IApiClient } from '../api'

const vault: VaultInfo = { id: 'v1', name: 'Test Vault', permission: 'owner', ownerName: 'admin' }
const tree: DirectoryTree = {
  name: 'root', type: 'directory', path: '', itemCount: 1,
  children: [{ name: 'docs', type: 'directory', path: 'docs', itemCount: 0, children: [] }],
}

function renderExplorer() {
  const apiClient = {
    saveFile: vi.fn().mockResolvedValue(undefined),
    deleteContent: vi.fn().mockResolvedValue(undefined),
    getDirectoryTree: vi.fn().mockResolvedValue(tree),
    getVaultTree: vi.fn().mockResolvedValue(tree),
  } as unknown as IApiClient
  const state: AppState = { ...initialState, vaults: [vault], selectedVaultId: 'v1', vaultTrees: { v1: tree } }
  const utils = render(
    React.createElement(
      AppContext.Provider,
      { value: { state, dispatch: vi.fn(), apiClient } },
      React.createElement(TabProvider, null, React.createElement(FileExplorer)),
    ),
  )
  return { apiClient, ...utils }
}

describe('FileExplorer "New folder"', () => {
  beforeEach(() => { clearWorkspaceStore() })

  it('creates the folder under the typed name, without appending ".md"', async () => {
    const { apiClient, container } = renderExplorer()
    fireEvent.click(screen.getByText('Test Vault'))
    const row = await waitFor(() => {
      const found = Array.from(container.querySelectorAll('.tree-node-row')).find((r) => r.textContent?.includes('docs'))
      if (!found) throw new Error('row docs not found')
      return found as HTMLElement
    })
    fireEvent.contextMenu(row)
    const item = await screen.findByRole('menuitem', { name: /Neuer Ordner|New folder/ })
    fireEvent.click(within(item).getByRole('button'))

    const input = await screen.findByRole('textbox')
    fireEvent.change(input, { target: { value: 'Projekte' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(apiClient.saveFile).toHaveBeenCalledWith('v1', 'docs/Projekte/.gitkeep', ''))
    expect(apiClient.deleteContent).toHaveBeenCalledWith('v1', 'docs/Projekte/.gitkeep')
  })
})
