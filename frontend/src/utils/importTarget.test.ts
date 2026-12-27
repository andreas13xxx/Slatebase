import { describe, it, expect } from 'vitest'
import { importTargetFolder } from './importTarget'

const exists = () => true

describe('importTargetFolder', () => {
  it('prefers the folder clicked in the explorer', () => {
    expect(importTargetFolder({
      vaultId: 'v1', focus: { vaultId: 'v1', folder: 'Archiv/2026' }, folderExists: exists,
      activeTab: { vaultId: 'v1', filePath: 'Projekte/Plan.md' },
    })).toBe('Archiv/2026')
  })

  it('a click on the vault header means the vault root', () => {
    expect(importTargetFolder({
      vaultId: 'v1', focus: { vaultId: 'v1', folder: '' }, folderExists: exists,
      activeTab: { vaultId: 'v1', filePath: 'Projekte/Plan.md' },
    })).toBe('')
  })

  it('ignores a clicked folder of another vault or one that no longer exists', () => {
    const activeTab = { vaultId: 'v1', filePath: 'Projekte/Plan.md' }
    expect(importTargetFolder({ vaultId: 'v1', focus: { vaultId: 'v2', folder: 'X' }, folderExists: exists, activeTab })).toBe('Projekte')
    expect(importTargetFolder({ vaultId: 'v1', focus: { vaultId: 'v1', folder: 'Weg' }, folderExists: () => false, activeTab })).toBe('Projekte')
  })

  it('falls back to the folder of the active note', () => {
    expect(importTargetFolder({ vaultId: 'v1', focus: null, folderExists: exists, activeTab: { vaultId: 'v1', filePath: 'Projekte/Alpha/Plan.md' } })).toBe('Projekte/Alpha')
  })

  it('is the vault root without a usable tab', () => {
    const base = { vaultId: 'v1', focus: null, folderExists: exists }
    expect(importTargetFolder({ ...base, activeTab: { vaultId: 'v1', filePath: 'Plan.md' } })).toBe('')
    expect(importTargetFolder({ ...base, activeTab: undefined })).toBe('')
    expect(importTargetFolder({ ...base, activeTab: { vaultId: 'v1', filePath: '__view::calendar' } })).toBe('')
    expect(importTargetFolder({ ...base, activeTab: { vaultId: 'v2', filePath: 'Projekte/Plan.md' } })).toBe('')
  })
})
