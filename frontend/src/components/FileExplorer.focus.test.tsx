import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import React from 'react'
import { FileExplorer } from './FileExplorer'
import { AppContext, initialState } from '../state'
import { TabProvider } from '../state/tabContext'
import { clear as clearWorkspaceStore } from '../state/workspaceStore'
import { getExplorerFocus, clearExplorerFocus } from '../state/explorerFocusStore'
import type { AppState, DirectoryTree, VaultInfo } from '../types'
import type { IApiClient } from '../api'

const vault: VaultInfo = { id: 'v1', name: 'Test Vault', permission: 'owner', ownerName: 'admin' }
const tree: DirectoryTree = {
  name: 'root', type: 'directory', path: '', itemCount: 1,
  children: [{
    name: 'docs', type: 'directory', path: 'docs', itemCount: 1,
    children: [{ name: 'a.md', type: 'file', path: 'docs/a.md', size: 1 }],
  }],
}

function renderExplorer() {
  const apiClient = {
    getDirectoryTree: vi.fn().mockResolvedValue(tree),
    getVaultTree: vi.fn().mockResolvedValue(tree),
    fetchFileContent: vi.fn().mockResolvedValue({ content: '', path: 'docs/a.md' }),
  } as unknown as IApiClient
  const state: AppState = { ...initialState, vaults: [vault], selectedVaultId: 'v1', vaultTrees: { v1: tree } }
  return render(
    React.createElement(
      AppContext.Provider,
      { value: { state, dispatch: vi.fn(), apiClient } },
      React.createElement(TabProvider, null, React.createElement(FileExplorer)),
    ),
  )
}

describe('FileExplorer remembers the clicked folder (import target)', () => {
  beforeEach(() => { clearWorkspaceStore(); clearExplorerFocus() })

  it('a click on the vault header means the vault root, a click on a folder means that folder', async () => {
    renderExplorer()
    fireEvent.click(screen.getByText('Test Vault'))
    expect(getExplorerFocus()).toEqual({ vaultId: 'v1', folder: '' })

    fireEvent.click(await screen.findByText('docs'))
    await waitFor(() => expect(getExplorerFocus()).toEqual({ vaultId: 'v1', folder: 'docs' }))
  })

  it('a click on a file means the folder that holds it', async () => {
    renderExplorer()
    fireEvent.click(screen.getByText('Test Vault'))
    fireEvent.click(await screen.findByText('docs'))
    const file = await screen.findByText('a')
    clearExplorerFocus()
    fireEvent.click(file)
    await waitFor(() => expect(getExplorerFocus()).toEqual({ vaultId: 'v1', folder: 'docs' }))
  })
})
