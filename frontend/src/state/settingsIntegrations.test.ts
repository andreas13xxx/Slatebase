import { beforeEach, describe, expect, it } from 'vitest'
import { createSettingsRegistry } from './settingsRegistry'
import { restoreSettingsNav } from './settingsPersistence'
import { SETTINGS_NAV_KEY, createSettingsReducer, initialSettingsState } from './settingsState'

describe('Integrationen category', () => {
  const registry = createSettingsRegistry()

  it('groups companion, mail-import, calendar, timeline, owntracks and whatsapp and nothing else', () => {
    expect(registry.getSections('integrations', false).map((s) => s.id)).toEqual(['companion', 'mail-import', 'calendar', 'timeline', 'owntracks', 'whatsapp'])
  })

  it('is visible to everyone, between vault and administration', () => {
    expect(registry.getCategories(false)).toEqual(['account', 'vault', 'integrations'])
    expect(registry.getCategories(true)).toEqual(['account', 'vault', 'integrations', 'administration'])
  })

  it('lists git-sync under vault and no longer under integrations', () => {
    const vaultIds = registry.getSections('vault', false).map((s) => s.id)
    expect(vaultIds).toContain('git-sync')
    expect(vaultIds).not.toContain('mail-import')
  })

  it('makes the companion vault specific and gated by its feature toggle', () => {
    expect(registry.findSection('companion')).toMatchObject({
      category: 'integrations',
      requiresVault: true,
      requiresAdmin: false,
      feature: 'companion',
    })
  })

  it('keeps the gates of git-sync (vault) and mail-import (user level)', () => {
    expect(registry.findSection('git-sync')).toMatchObject({ category: 'vault', requiresVault: true, feature: 'git-sync' })
    expect(registry.findSection('mail-import')).toMatchObject({ category: 'integrations', requiresVault: false, feature: 'mail-import' })
  })
})

describe('navigation into Integrationen', () => {
  beforeEach(() => { sessionStorage.clear() })

  it('navigates to the companion section', () => {
    const reducer = createSettingsReducer(false)
    const next = reducer(initialSettingsState, { type: 'NAVIGATE', payload: { category: 'integrations', section: 'companion' } })
    expect(next).toMatchObject({ category: 'integrations', section: 'companion' })
  })

  it('maps a stored legacy position of mail-import to the new category', () => {
    sessionStorage.setItem(SETTINGS_NAV_KEY, JSON.stringify({ category: 'vault', section: 'mail-import', selectedVaultId: null }))
    expect(restoreSettingsNav(false, [])).toMatchObject({ category: 'integrations', section: 'mail-import' })
  })

  it('maps a stored integrations position of git-sync back to vault', () => {
    sessionStorage.setItem(SETTINGS_NAV_KEY, JSON.stringify({ category: 'integrations', section: 'git-sync', selectedVaultId: null }))
    expect(restoreSettingsNav(false, [])).toMatchObject({ category: 'vault', section: 'git-sync' })
  })

  it('restores a stored integrations position as it is', () => {
    sessionStorage.setItem(SETTINGS_NAV_KEY, JSON.stringify({ category: 'integrations', section: 'companion', selectedVaultId: 'v1' }))
    expect(restoreSettingsNav(false, ['v1'])).toMatchObject({ category: 'integrations', section: 'companion', selectedVaultId: 'v1' })
  })

  it('still refuses a vault section under the wrong category', () => {
    sessionStorage.setItem(SETTINGS_NAV_KEY, JSON.stringify({ category: 'vault', section: 'companion', selectedVaultId: null }))
    expect(restoreSettingsNav(false, [])).toBeNull()
  })
})
