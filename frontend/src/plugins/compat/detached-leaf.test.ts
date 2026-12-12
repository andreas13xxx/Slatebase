import { describe, it, expect, vi } from 'vitest'
import { WorkspaceLeaf } from './view-registry'

describe('detached WorkspaceLeaf (new WorkspaceLeaf(app))', () => {
  it('detach() works without a registry (Hover Editor)', async () => {
    const leaf = new WorkspaceLeaf({})
    await expect(leaf.detach()).resolves.toBeUndefined()
  })

  it('setViewState() warns instead of throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const leaf = new WorkspaceLeaf({})
    await expect(leaf.setViewState({ type: 'x' })).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
