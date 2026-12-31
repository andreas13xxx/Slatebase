import { describe, it, expect } from 'vitest'
import { mkdtemp, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitSyncStatusStore } from './status-store.js'
import type { GitSyncRemoteStatus } from './types.js'

describe('GitSyncStatusStore.removeVault', () => {
  it('deletes the vault status file and tolerates a missing one', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'git-sync-status-'))
    try {
      const store = new GitSyncStatusStore(dataDir)
      await store.setStatus('v1', { remoteId: 'r1' } as GitSyncRemoteStatus)
      const file = join(dataDir, 'git-sync', 'status', 'v1.json')
      await access(file)

      await store.removeVault('v1')

      await expect(access(file)).rejects.toThrow()
      expect(await store.getStatus('v1', 'r1')).toBeNull()
      await expect(store.removeVault('v1')).resolves.toBeUndefined()
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
