import { describe, it, expect } from 'vitest'
import { importTargetFolder } from './importTarget'

describe('importTargetFolder', () => {
  it('is the folder of the active note', () => {
    expect(importTargetFolder('v1', { vaultId: 'v1', filePath: 'Projekte/Alpha/Plan.md' })).toBe('Projekte/Alpha')
  })

  it('is the vault root for a note in the root, no tab, a view tab or a tab of another vault', () => {
    expect(importTargetFolder('v1', { vaultId: 'v1', filePath: 'Plan.md' })).toBe('')
    expect(importTargetFolder('v1', undefined)).toBe('')
    expect(importTargetFolder('v1', { vaultId: 'v1', filePath: '__view::calendar' })).toBe('')
    expect(importTargetFolder('v1', { vaultId: 'v2', filePath: 'Projekte/Plan.md' })).toBe('')
  })
})
