import { describe, expect, it, vi } from 'vitest'
import { createGitSyncVaultCleanup, createUserDeletionHook, createVaultDeletionHook } from './deletion-hooks.js'
import type { ILogger } from './logger/index.js'

function setup() {
  const calls: string[] = []
  const record = (name: string) => vi.fn(async (...args: unknown[]) => { calls.push(`${name}:${args.join(',')}`) })
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ILogger & { error: ReturnType<typeof vi.fn> }
  const deps = {
    pluginStore: { deleteAllForVault: record('plugins') },
    keychainService: { deleteAllForVault: record('keychain') },
    mailImportOwnerData: { onVaultDeleted: record('mailImport') },
    publicShareService: { onVaultDeleted: record('publicShares') },
    linkIndexCache: { delete: vi.fn((vaultId: string) => { calls.push(`linkIndex:${vaultId}`) }) },
    timelineOwnerData: { onVaultDeleted: record('timeline') },
    ownTracksOwnerData: { onVaultDeleted: record('ownTracks') },
    whatsAppOwnerData: { onVaultDeleted: record('whatsApp') },
    preferences: { deleteVaultSettingsEverywhere: record('preferences') },
    gitSyncVaultData: { onVaultDeleted: record('gitSync') },
    logger,
  }
  return { deps, calls, logger }
}

/** Lets the fire-and-forget chains settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('createVaultDeletionHook', () => {
  it('removes the public links of the deleted vault, next to every other cleanup', async () => {
    const { deps, calls } = setup()
    createVaultDeletionHook(deps).onVaultDeleted('v1')
    await settle()
    expect(deps.publicShareService.onVaultDeleted).toHaveBeenCalledWith('v1')
    expect([...calls].sort()).toEqual([
      'gitSync:v1',
      'keychain:v1',
      'linkIndex:v1',
      'mailImport:v1',
      'ownTracks:v1',
      'plugins:v1',
      'preferences:v1',
      'publicShares:v1',
      'timeline:v1',
      'whatsApp:v1',
    ])
  })

  it('logs a failed public link cleanup and still runs the others', async () => {
    const { deps, calls, logger } = setup()
    deps.publicShareService.onVaultDeleted = vi.fn(async () => { throw new Error('disk full') })
    createVaultDeletionHook(deps).onVaultDeleted('v1')
    await settle()
    expect(logger.error).toHaveBeenCalledWith('Public share cleanup failed after vault deletion', { vaultId: 'v1', error: 'disk full' })
    expect(calls).toContain('plugins:v1')
    expect(calls).toContain('linkIndex:v1')
  })
})

describe('vault deletion robustness', () => {
  it('does not throw when a step throws synchronously, and still runs the rest', async () => {
    const { deps, calls, logger } = setup()
    deps.linkIndexCache.delete = vi.fn(() => { throw new Error('boom') })
    deps.pluginStore.deleteAllForVault = vi.fn(() => { throw new Error('sync boom') }) as never
    expect(() => createVaultDeletionHook(deps).onVaultDeleted('v1')).not.toThrow()
    await settle()
    expect(logger.error).toHaveBeenCalledWith('Plugin cleanup failed after vault deletion', { vaultId: 'v1', error: 'sync boom' })
    expect(logger.error).toHaveBeenCalledWith('Link index cache cleanup failed after vault deletion', { vaultId: 'v1', error: 'boom' })
    expect(calls).toContain('gitSync:v1')
  })
})

describe('createGitSyncVaultCleanup', () => {
  it('removes credentials, status and config of the vault, even after a failure', async () => {
    const calls: string[] = []
    const cleanup = createGitSyncVaultCleanup({
      configStore: { removeVault: async (v) => { calls.push(`config:${v}`) } },
      statusStore: { removeVault: async (v) => { calls.push(`status:${v}`) } },
      secretStore: { deleteAll: async () => { throw new Error('locked') } },
      secretModuleId: 'git-sync',
    })
    await expect(cleanup.onVaultDeleted('v1')).rejects.toThrow('credentials: locked')
    expect(calls).toEqual(['status:v1', 'config:v1'])
  })

  it('deletes the secrets of the whole module without needing the remote list', async () => {
    const deleteAll = vi.fn(async () => {})
    await createGitSyncVaultCleanup({
      configStore: { removeVault: async () => {} },
      statusStore: { removeVault: async () => {} },
      secretStore: { deleteAll },
      secretModuleId: 'git-sync',
    }).onVaultDeleted('v1')
    expect(deleteAll).toHaveBeenCalledWith('v1', 'git-sync')
  })
})

describe('createUserDeletionHook', () => {
  it('removes the public links the deleted user created', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({ getPublicShareService: () => ({ onUserDeleted }), getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }), getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }), getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }), getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }), getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }) })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })

  it('resolves the service only when called (it is built after the user service)', async () => {
    const getPublicShareService = vi.fn(() => ({ onUserDeleted: async () => {} }))
    const hook = createUserDeletionHook({ getPublicShareService, getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }), getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }), getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }), getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }), getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }) })
    expect(getPublicShareService).not.toHaveBeenCalled()
    await hook('u1')
    expect(getPublicShareService).toHaveBeenCalledOnce()
  })

  it('removes the mail import data of the deleted user', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({
      getPublicShareService: () => ({ onUserDeleted: async () => {} }),
      getMailImportOwnerData: () => ({ onUserDeleted }),
      getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }),
      getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }),
      getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }),
      getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }),
    })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })

  it('removes the calendar data of the deleted user', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({
      getPublicShareService: () => ({ onUserDeleted: async () => {} }),
      getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }),
      getCalendarOwnerData: () => ({ onUserDeleted }),
      getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }),
      getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }),
      getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }),
    })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })

  it('removes the timeline data of the deleted user', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({
      getPublicShareService: () => ({ onUserDeleted: async () => {} }),
      getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }),
      getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }),
      getTimelineOwnerData: () => ({ onUserDeleted }),
      getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }),
      getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }),
    })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })

  it('removes the OwnTracks data of the deleted user', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({
      getPublicShareService: () => ({ onUserDeleted: async () => {} }),
      getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }),
      getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }),
      getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }),
      getOwnTracksOwnerData: () => ({ onUserDeleted }),
      getWhatsAppOwnerData: () => ({ onUserDeleted: async () => {} }),
    })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })

  it('runs every cleanup even when one fails, then reports all failures', async () => {
    const ran: string[] = []
    const ok = (name: string) => () => ({ onUserDeleted: async () => { ran.push(name) } })
    const failing = (name: string) => () => ({ onUserDeleted: async () => { ran.push(name); throw new Error(`${name} kaputt`) } })
    const hook = createUserDeletionHook({
      getPublicShareService: ok('shares'),
      getMailImportOwnerData: failing('mail'),
      getCalendarOwnerData: ok('calendar'),
      getTimelineOwnerData: failing('timeline'),
      getOwnTracksOwnerData: ok('owntracks'),
      getWhatsAppOwnerData: ok('whatsapp'),
    })
    await expect(hook('u1')).rejects.toThrow(/2 step\(s\): mail import: mail kaputt; timeline: timeline kaputt/)
    expect(ran).toEqual(['shares', 'mail', 'calendar', 'timeline', 'owntracks', 'whatsapp'])
  })

  it('removes the WhatsApp data of the deleted user', async () => {
    const onUserDeleted = vi.fn(async () => {})
    await createUserDeletionHook({
      getPublicShareService: () => ({ onUserDeleted: async () => {} }),
      getMailImportOwnerData: () => ({ onUserDeleted: async () => {} }),
      getCalendarOwnerData: () => ({ onUserDeleted: async () => {} }),
      getTimelineOwnerData: () => ({ onUserDeleted: async () => {} }),
      getOwnTracksOwnerData: () => ({ onUserDeleted: async () => {} }),
      getWhatsAppOwnerData: () => ({ onUserDeleted }),
    })('u1')
    expect(onUserDeleted).toHaveBeenCalledWith('u1')
  })
})
