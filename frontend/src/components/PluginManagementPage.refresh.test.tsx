import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { PluginManagementPage } from './PluginManagementPage'
import { dispatchRealtimeVaultChange } from '../state/realtimeVaultBridge'
import type { IApiClient } from '../api'
import { PluginContext, type PluginContextValue } from '../plugins/compat/plugin-context'

function manifest(id: string, name: string) {
  return { id, name, version: '1.0.0', author: 'A', description: '' }
}

function createApiClient(listPlugins: ReturnType<typeof vi.fn>): IApiClient {
  return {
    listPlugins,
    loadRegistry: vi.fn().mockResolvedValue({ version: 1, plugins: {} }),
    loadBundle: vi.fn().mockResolvedValue(''),
    checkPluginUpdates: vi.fn().mockResolvedValue({ plugins: [] }),
  } as unknown as IApiClient
}

function change(path: string, vaultId = 'vault-1'): void {
  act(() => {
    dispatchRealtimeVaultChange({ vaultId, action: 'saved', path, userId: 'other', username: 'other' })
  })
}

describe('PluginManagementPage refresh on vault changes', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows a plugin that another user installed, without a loading state', async () => {
    const listPlugins = vi.fn().mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin')] })
    render(<PluginManagementPage apiClient={createApiClient(listPlugins)} vaultId="vault-1" />)
    await screen.findByText('Alpha Plugin')

    listPlugins.mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin'), manifest('beta', 'Beta Plugin')] })
    change('.obsidian/plugins/beta/manifest.json')

    await screen.findByText('Beta Plugin')
    expect(screen.getByText('Alpha Plugin')).toBeTruthy()
    expect(screen.queryByText('Plugins werden geladen…')).toBeNull()
  })

  it('keeps showing the list when the background refresh fails', async () => {
    const listPlugins = vi.fn().mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin')] })
    render(<PluginManagementPage apiClient={createApiClient(listPlugins)} vaultId="vault-1" />)
    await screen.findByText('Alpha Plugin')

    listPlugins.mockRejectedValue(new Error('offline'))
    change('.obsidian/community-plugins.json')

    await waitFor(() => expect(listPlugins).toHaveBeenCalledTimes(2))
    expect(screen.getByText('Alpha Plugin')).toBeTruthy()
    expect(screen.queryByText(/Fehler beim Laden/)).toBeNull()
  })

  it('does not reload the list when the plugin context value changes', async () => {
    // Regression: the provider builds a new context value on every render. As a load dependency it
    // re-ran the non-silent load, remounting an open settings dialog with an empty host.
    const listPlugins = vi.fn().mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin')] })
    const apiClient = createApiClient(listPlugins)
    const contextValue = () => ({ settingTabRegistry: new Map() }) as unknown as PluginContextValue
    const { rerender } = render(
      <PluginContext.Provider value={contextValue()}>
        <PluginManagementPage apiClient={apiClient} vaultId="vault-1" />
      </PluginContext.Provider>,
    )
    await screen.findByText('Alpha Plugin')

    rerender(
      <PluginContext.Provider value={contextValue()}>
        <PluginManagementPage apiClient={apiClient} vaultId="vault-1" />
      </PluginContext.Provider>,
    )
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(listPlugins).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Plugins werden geladen…')).toBeNull()
  })

  it('shows the settings button for a tab registered after the list loaded', async () => {
    // The load no longer re-runs on a new context value, so the registry is read at render instead.
    const listPlugins = vi.fn().mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin')] })
    const apiClient = {
      ...createApiClient(listPlugins),
      loadRegistry: vi.fn().mockResolvedValue({ version: 1, plugins: { alpha: { status: 'active' } } }),
      loadSettings: vi.fn().mockResolvedValue(null),
    } as unknown as IApiClient
    const withTabs = (ids: string[]) => ({ settingTabRegistry: new Map(ids.map((id) => [id, {}])) }) as unknown as PluginContextValue
    const { rerender, container } = render(
      <PluginContext.Provider value={withTabs([])}>
        <PluginManagementPage apiClient={apiClient} vaultId="vault-1" />
      </PluginContext.Provider>,
    )
    await screen.findByText('Alpha Plugin')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(container.querySelector('.plugin-card-btn--settings')).toBeNull()

    rerender(
      <PluginContext.Provider value={withTabs(['alpha'])}>
        <PluginManagementPage apiClient={apiClient} vaultId="vault-1" />
      </PluginContext.Provider>,
    )

    expect(container.querySelector('.plugin-card-btn--settings')).not.toBeNull()
  })

  it('ignores changes of other vaults, notes and a plugin\'s own data.json', async () => {
    const listPlugins = vi.fn().mockResolvedValue({ plugins: [manifest('alpha', 'Alpha Plugin')] })
    render(<PluginManagementPage apiClient={createApiClient(listPlugins)} vaultId="vault-1" />)
    await screen.findByText('Alpha Plugin')

    change('.obsidian/plugins/beta/manifest.json', 'vault-2')
    change('notes/a.md')
    change('.obsidian/plugins/alpha/data.json')
    await new Promise((resolve) => setTimeout(resolve, 500))

    expect(listPlugins).toHaveBeenCalledTimes(1)
  })
})
