import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { CommandRegistry } from '../plugins/compat/command-registry'
import type { DirectoryTree } from '../types'

// Captures what the container hands to the palette on every render.
const paletteProps: Array<{ onExecute: (id: string) => void }> = []
vi.mock('./CommandPalette', () => ({
  CommandPalette: (props: { onExecute: (id: string) => void }) => {
    paletteProps.push(props)
    return null
  },
}))

const mockOpenTab = vi.fn(() => Promise.resolve())
vi.mock('../state/tabActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../state/tabActions')>()),
  openTab: (...args: unknown[]) => mockOpenTab(...(args as [])),
}))

const registry = new CommandRegistry()
vi.mock('../plugins/compat/plugin-context', () => ({
  usePluginContext: () => ({ commandRegistry: registry }),
}))
vi.mock('../state/featureContext', () => ({ useFeatureContext: () => ({ isEnabled: () => false }) }))
vi.mock('../state/tabContext', () => ({
  useTabContext: () => ({ tabState: { tabs: [], activeTabId: null }, tabDispatch: vi.fn() }),
}))
vi.mock('../state/paneTreeContext', () => ({
  usePaneTree: () => ({ paneTree: { root: { type: 'pane', id: 'p1' }, activePaneId: 'p1' }, paneTreeDispatch: vi.fn() }),
}))
vi.mock('../state/authContext', () => ({
  useAuthContext: () => ({ authState: { user: { id: 'u1', role: 'user' } }, authDispatch: vi.fn() }),
}))
vi.mock('../state/panelContext', () => ({
  useLeftPanelContext: () => ({ state: { sections: [] }, dispatch: vi.fn() }),
  useRightPanelContext: () => ({ state: { sections: [] }, dispatch: vi.fn() }),
}))
vi.mock('../state/searchContext', () => ({
  useSearchContext: () => ({ state: { query: '', caseSensitive: false, regex: false } }),
}))
vi.mock('../state/navigationHistoryContext', () => ({
  useNavigationHistory: () => ({ goBack: vi.fn(), goForward: vi.fn() }),
}))

let appState: Record<string, unknown> = {}
vi.mock('../state/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../state/index')>()),
  useAppContext: () => ({ state: appState, dispatch: vi.fn(), apiClient: {} }),
}))

import { CommandPaletteContainer } from './CommandPaletteContainer'

const noop = (): void => {}
const props: ComponentProps<typeof CommandPaletteContainer> = {
  onNavigate: noop, onCreateVault: noop, onCreateFile: noop, onCreateFolder: noop,
  onCreateCanvas: noop, onCreateBase: noop, onImportFile: noop, onImportFolder: noop,
  onExportVault: noop, onOpenGraph: noop, onOpenActivity: noop, onOpenMail: noop,
  onOpenLocalGraph: noop, onDailyNote: noop, onDailyNoteOffset: noop,
  showSidebar: true, showRightPanel: true, onToggleSidebar: noop, onToggleRightPanel: noop,
  onOpenSettings: noop, onLogout: noop, onToggleTheme: noop,
}

const tree: DirectoryTree = {
  name: 'root', path: '', type: 'directory',
  children: [{ name: 'Note.md', path: 'Note.md', type: 'file' }],
} as DirectoryTree

function stateWith(vaultTree: DirectoryTree | null): Record<string, unknown> {
  return {
    selectedVaultId: 'v1',
    vaults: [{ id: 'v1', name: 'Vault', ownerId: 'u1' }],
    vaultTrees: { v1: vaultTree },
    directoryTree: vaultTree,
  }
}

describe('CommandPaletteContainer', () => {
  beforeEach(() => {
    paletteProps.length = 0
    mockOpenTab.mockClear()
  })

  it('runs a built-in command against the current state, not the state of an earlier render', () => {
    // First render: the vault tree has not loaded yet.
    appState = stateWith(null)
    const { rerender } = render(<CommandPaletteContainer {...props} />)

    // The tree arrives; the palette gets the handler of this render.
    appState = stateWith(tree)
    rerender(<CommandPaletteContainer {...props} />)

    const latest = paletteProps[paletteProps.length - 1]
    latest?.onExecute('slatebase:open-random-note')

    expect(mockOpenTab).toHaveBeenCalledTimes(1)
    expect(mockOpenTab.mock.calls[0]).toEqual(expect.arrayContaining(['v1', 'Note.md', 'Note.md']))
  })
})
