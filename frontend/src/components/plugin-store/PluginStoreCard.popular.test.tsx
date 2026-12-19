/**
 * Tests for the "popular" marker on PluginStoreCard and the popular plugin list.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PluginStoreCard } from './PluginStoreCard'
import { POPULAR_PLUGIN_IDS } from './popularPlugins'
import type { PluginStoreDisplayEntry } from './types'

function createTestPlugin(overrides: Partial<PluginStoreDisplayEntry> = {}): PluginStoreDisplayEntry {
  return {
    id: 'test-plugin',
    name: 'Test Plugin',
    author: 'Test Author',
    description: 'A test plugin description',
    repo: 'owner/test-plugin',
    isInstalled: false,
    hasUpdate: false,
    status: 'available',
    ...overrides,
  }
}

describe('PluginStoreCard popular marker', () => {
  it('shows the popular icon for a popular plugin', () => {
    render(<PluginStoreCard plugin={createTestPlugin({ isPopular: true })} onInstall={vi.fn()} onUpdate={vi.fn()} />)
    expect(screen.getByRole('img', { name: /Beliebt/ })).toBeInTheDocument()
  })

  it('shows no popular icon otherwise', () => {
    render(<PluginStoreCard plugin={createTestPlugin()} onInstall={vi.fn()} onUpdate={vi.fn()} />)
    expect(screen.queryByRole('img', { name: /Beliebt/ })).not.toBeInTheDocument()
  })
})

describe('POPULAR_PLUGIN_IDS', () => {
  it('holds 100 plugin ids', () => {
    expect(POPULAR_PLUGIN_IDS.size).toBe(100)
  })
})
