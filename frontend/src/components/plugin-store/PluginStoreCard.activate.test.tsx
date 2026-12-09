import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PluginStoreCard } from './PluginStoreCard'
import type { PluginStoreDisplayEntry } from './types'

function createInstalledPlugin(overrides: Partial<PluginStoreDisplayEntry> = {}): PluginStoreDisplayEntry {
  return {
    id: 'test-plugin',
    name: 'Test Plugin',
    author: 'Test Author',
    description: 'desc',
    repo: 'owner/test-plugin',
    isInstalled: true,
    installedVersion: '1.0.0',
    hasUpdate: false,
    status: 'installed',
    ...overrides,
  }
}

describe('PluginStoreCard activate button', () => {
  const noop = vi.fn()

  it('shows "Aktivieren" for an installed but inactive plugin and activates it without opening the detail', () => {
    const onEnable = vi.fn()
    const onClick = vi.fn()
    render(<PluginStoreCard plugin={createInstalledPlugin({ isInactive: true })} onInstall={noop} onUpdate={noop} onClick={onClick} onEnable={onEnable} />)

    fireEvent.click(screen.getByRole('button', { name: 'Aktivieren' }))

    expect(onEnable).toHaveBeenCalledWith('test-plugin')
    expect(onClick).not.toHaveBeenCalled()
  })

  it('shows no activate button for an active plugin', () => {
    render(<PluginStoreCard plugin={createInstalledPlugin({ isInactive: false })} onInstall={noop} onUpdate={noop} onEnable={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Aktivieren' })).toBeNull()
  })

  it('disables the button while activating', () => {
    render(<PluginStoreCard plugin={createInstalledPlugin({ isInactive: true, isEnabling: true })} onInstall={noop} onUpdate={noop} onEnable={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Aktivieren' })).toBeDisabled()
  })
})
