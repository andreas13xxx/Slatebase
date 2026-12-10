import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import type { Dispatch } from 'react'
import { FileExplorer } from './FileExplorer'
import { AppContext, initialState } from '../state'
import { TabProvider } from '../state/tabContext'
import type { AppAction, DirectoryTree, VaultInfo } from '../types'
import type { IApiClient } from '../api'
import { clear as clearWorkspaceStore } from '../state/workspaceStore'
import {
  _reset as resetVaultSettings,
  initialize as initializeVaultSettings,
  setActiveVault,
  getVaultSettings,
} from '../state/vaultSettingsStore'

const tree: DirectoryTree = {
  name: 'root', type: 'directory', path: '', itemCount: 3,
  children: [
    {
      name: 'Projekte', type: 'directory', path: 'Projekte', itemCount: 2,
      children: [
        { name: 'Übersicht.md', type: 'file', path: 'Projekte/Übersicht.md', size: 10 },
        { name: 'Todo.md', type: 'file', path: 'Projekte/Todo.md', size: 10 },
      ],
    },
    { name: 'readme.md', type: 'file', path: 'readme.md', size: 256 },
  ],
}

const saveVaultSettings = vi.fn(async (_vaultId: string, patch: object) => ({ settings: { ...patch } }))

function renderExplorer() {
  const vault: VaultInfo = { id: 'vault-123', name: 'Test Vault', permission: 'owner', ownerName: 'admin' }
  const dispatch = vi.fn() as Dispatch<AppAction>
  const apiClient = { fetchVaultTree: vi.fn().mockResolvedValue(tree) } as unknown as IApiClient
  render(
    React.createElement(
      AppContext.Provider,
      { value: { state: { ...initialState, vaults: [vault], vaultTrees: { 'vault-123': tree }, vaultTreesLoading: new Set<string>() }, dispatch, apiClient } },
      React.createElement(TabProvider, null, React.createElement(FileExplorer)),
    ),
  )
}

beforeEach(async () => {
  resetVaultSettings()
  localStorage.clear()
  saveVaultSettings.mockClear()
  initializeVaultSettings({
    getVaultSettings: vi.fn().mockRejectedValue(new Error('offline')),
    saveVaultSettings,
  } as unknown as IApiClient)
  await setActiveVault('vault-123')
})

afterEach(() => {
  cleanup()
  clearWorkspaceStore()
})

describe('FileExplorer search filter', () => {
  it('is hidden by default and toggled from the explorer toolbar, stored per user and vault', async () => {
    renderExplorer()
    const user = userEvent.setup()
    expect(screen.queryByRole('textbox', { name: 'Dateien nach Namen filtern' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Suchfilter anzeigen' }))
    expect(screen.getByRole('textbox', { name: 'Dateien nach Namen filtern' })).toBeInTheDocument()
    expect(getVaultSettings().explorerSearchFilter).toBe(true)
    expect(screen.getByRole('button', { name: 'Suchfilter ausblenden' })).toHaveAttribute('aria-pressed', 'true')

    await waitFor(() => expect(saveVaultSettings).toHaveBeenCalledWith('vault-123', { explorerSearchFilter: true }), { timeout: 3000 })
  })

  it('filters by name ignoring case and accents, keeps parent folders open and clears with Escape', async () => {
    renderExplorer()
    const user = userEvent.setup()
    await user.click(screen.getByText('Test Vault'))
    await user.click(screen.getByRole('button', { name: 'Suchfilter anzeigen' }))

    const input = screen.getByRole('textbox', { name: 'Dateien nach Namen filtern' })
    await user.type(input, 'UBERSICHT')
    expect(screen.getByText('Projekte')).toBeInTheDocument()
    expect(screen.getByText('Übersicht')).toBeInTheDocument()
    expect(screen.queryByText('Todo')).toBeNull()
    expect(screen.queryByText('readme')).toBeNull()

    await user.keyboard('{Escape}')
    expect(input).toHaveValue('')
    expect(screen.getByText('readme')).toBeInTheDocument()
  })

  it('can also be switched on from a folder context menu', async () => {
    renderExplorer()
    const user = userEvent.setup()
    await user.click(screen.getByText('Test Vault'))
    await user.pointer({ keys: '[MouseRight]', target: screen.getByText('Projekte') })
    await user.click(screen.getByText('Suchfilter anzeigen'))
    expect(screen.getByRole('textbox', { name: 'Dateien nach Namen filtern' })).toBeInTheDocument()
    expect(getVaultSettings().explorerSearchFilter).toBe(true)
  })

  it('says so when nothing matches', async () => {
    renderExplorer()
    const user = userEvent.setup()
    await user.click(screen.getByText('Test Vault'))
    await user.click(screen.getByRole('button', { name: 'Suchfilter anzeigen' }))
    await user.type(screen.getByRole('textbox', { name: 'Dateien nach Namen filtern' }), 'zzz')
    expect(screen.getByText('Keine Treffer')).toBeInTheDocument()
  })
})
