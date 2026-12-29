import { describe, expect, it, vi } from 'vitest'
import { createUserDeletionHook, createVaultDeletionHook } from './deletion-hooks.js'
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
      'keychain:v1',
      'linkIndex:v1',
      'mailImport:v1',
      'ownTracks:v1',
      'plugins:v1',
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
