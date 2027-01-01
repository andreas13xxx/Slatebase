// OrphanAccountSweep — removes calendar and mail-import data that earlier failures left behind.
//
// Accounts (`calendar/accounts/<user>.json`, `mail-import/config/<user>.json`) and their secrets
// (`module-secrets/<user>/<module>/secrets.json`) are separate files. A failed create-then-rollback, or a
// half-finished delete, can leave one side without the other:
//   - an account whose secret is missing can never sign in;
//   - a secret or status entry whose account is gone is dead weight holding a credential.
//
// Rules: only ENOENT proves absence. A file that cannot be read (EPERM/EBUSY) or parsed is never treated as
// "no data": the owner is skipped and a warning says why. An account younger than `graceMs` is kept, because
// a create may still be storing its secret. The sweep runs once at startup, before routes and schedulers
// start, so no create is in flight; the grace time is the second line of defence. An account of a mail
// import whose target vault was deleted is NOT an orphan: that is deliberately kept (switched off) so the
// user can point it at another vault.

import type { ILogger } from '../logger/index.js'
import type { IInspectableModuleSecretStore } from '../shared-secrets/index.js'
import type { ICalendarAccountStore } from '../calendar/account-store.js'
import type { IMailImportConfigStore } from '../mail-import/config-store.js'
import type { IMailImportStatusStore } from '../mail-import/status-store.js'
import type { IImportedMessageStore } from '../mail-import/imported-message-store.js'
import type { JsonFileInspection } from '../shared/json-file-store.js'

/** Accounts younger than this are never removed: their create may still be storing the secret. */
export const ORPHAN_SWEEP_GRACE_MS = 10 * 60 * 1000

/** What one sweep removed. */
export interface OrphanSweepResult {
  calendarAccounts: number
  mailAccounts: number
  secrets: number
  statuses: number
  /** Owners skipped because a file could not be read or parsed. */
  skippedOwners: number
}

export interface IOrphanAccountSweep {
  /** Removes provably orphaned calendar and mail-import data; never throws for a single bad owner. */
  run(): Promise<OrphanSweepResult>
}

export interface OrphanAccountSweepDeps {
  calendarAccounts: Pick<ICalendarAccountStore, 'listOwnerIds' | 'inspectOwner' | 'removeAccounts'>
  mailConfigs: Pick<IMailImportConfigStore, 'listOwnerIdsWithConfigs' | 'inspectOwner' | 'removeConfigs'>
  mailStatuses: Pick<IMailImportStatusStore, 'inspectOwner' | 'removeStatuses'>
  mailImported: Pick<IImportedMessageStore, 'clear'>
  secrets: Pick<IInspectableModuleSecretStore, 'inspectSecretIds' | 'deleteSecret'>
  calendarSecretModuleId: string
  mailSecretModuleId: string
  logger: ILogger
  graceMs?: number
  now?: () => number
}

interface AccountLike {
  id: string
  createdAt: string
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class OrphanAccountSweep implements IOrphanAccountSweep {
  constructor(private readonly deps: OrphanAccountSweepDeps) {}

  async run(): Promise<OrphanSweepResult> {
    const result: OrphanSweepResult = { calendarAccounts: 0, mailAccounts: 0, secrets: 0, statuses: 0, skippedOwners: 0 }
    const { deps } = this

    for (const ownerId of await deps.calendarAccounts.listOwnerIds()) {
      try {
        await this.sweepOwner(result, {
          kind: 'calendar',
          ownerId,
          moduleId: deps.calendarSecretModuleId,
          inspectAccounts: () => deps.calendarAccounts.inspectOwner(ownerId),
          removeAccounts: (ids) => deps.calendarAccounts.removeAccounts(ownerId, ids),
          describe: () => ({}),
        })
      } catch (error) {
        result.skippedOwners++
        deps.logger.warn('Orphan sweep failed for a calendar owner; left unchanged', { ownerId, reason: reasonOf(error) })
      }
    }

    for (const ownerId of await deps.mailConfigs.listOwnerIdsWithConfigs()) {
      try {
        await this.sweepOwner(result, {
          kind: 'mail-import',
          ownerId,
          moduleId: deps.mailSecretModuleId,
          inspectAccounts: () => deps.mailConfigs.inspectOwner(ownerId),
          removeAccounts: async (ids) => {
            await deps.mailConfigs.removeConfigs(ownerId, ids)
            for (const id of ids) await deps.mailImported.clear(ownerId, id)
          },
          describe: (account) => ({ vaultId: (account as { vaultId?: string }).vaultId }),
          afterSweep: (keptIds) => this.sweepStatuses(result, ownerId, keptIds),
        })
      } catch (error) {
        result.skippedOwners++
        deps.logger.warn('Orphan sweep failed for a mail-import owner; left unchanged', { ownerId, reason: reasonOf(error) })
      }
    }

    if (result.calendarAccounts + result.mailAccounts + result.secrets + result.statuses > 0 || result.skippedOwners > 0) {
      deps.logger.info('Orphan account sweep finished', { ...result })
    }
    return result
  }

  private async sweepOwner(
    result: OrphanSweepResult,
    o: {
      kind: 'calendar' | 'mail-import'
      ownerId: string
      moduleId: string
      inspectAccounts: () => Promise<JsonFileInspection<AccountLike[]>>
      removeAccounts: (ids: string[]) => Promise<void>
      describe: (account: AccountLike) => Record<string, unknown>
      afterSweep?: (keptIds: Set<string>) => Promise<void>
    },
  ): Promise<void> {
    const { deps } = this
    const accounts = await o.inspectAccounts()
    if (accounts.status === 'missing') return
    if (accounts.status !== 'ok') {
      this.skip(result, o.kind, o.ownerId, 'account file', accounts)
      return
    }
    const secrets = await deps.secrets.inspectSecretIds(o.ownerId, o.moduleId)
    let secretIds: Set<string>
    if (secrets.status === 'ok') secretIds = new Set(secrets.value)
    else if (secrets.status === 'missing') secretIds = new Set()
    else {
      this.skip(result, o.kind, o.ownerId, 'secrets file', secrets)
      return
    }

    const now = (deps.now ?? Date.now)()
    const graceMs = deps.graceMs ?? ORPHAN_SWEEP_GRACE_MS
    const orphans: AccountLike[] = []
    for (const account of accounts.value) {
      if (secretIds.has(account.id)) continue
      const created = Date.parse(account.createdAt)
      // An unparsable creation time cannot prove the account is old: keep it.
      if (Number.isNaN(created) || now - created < graceMs) continue
      orphans.push(account)
    }

    if (orphans.length > 0) {
      await o.removeAccounts(orphans.map((a) => a.id))
      for (const account of orphans) {
        if (o.kind === 'calendar') result.calendarAccounts++
        else result.mailAccounts++
        deps.logger.info('Orphan account removed: its secret is missing', { module: o.kind, ownerId: o.ownerId, accountId: account.id, ...o.describe(account) })
      }
    }

    const accountIds = new Set(accounts.value.map((a) => a.id))
    for (const secretId of secretIds) {
      if (accountIds.has(secretId)) continue
      try {
        await deps.secrets.deleteSecret(o.ownerId, o.moduleId, secretId)
        result.secrets++
        deps.logger.info('Orphan secret removed: its account is gone', { module: o.kind, ownerId: o.ownerId, accountId: secretId })
      } catch (error) {
        deps.logger.warn('Orphan secret could not be removed', { module: o.kind, ownerId: o.ownerId, accountId: secretId, reason: reasonOf(error) })
      }
    }

    const orphanIds = new Set(orphans.map((a) => a.id))
    await o.afterSweep?.(new Set(accounts.value.filter((a) => !orphanIds.has(a.id)).map((a) => a.id)))
  }

  private async sweepStatuses(result: OrphanSweepResult, ownerId: string, keptIds: Set<string>): Promise<void> {
    const { deps } = this
    const statuses = await deps.mailStatuses.inspectOwner(ownerId)
    if (statuses.status === 'missing') return
    if (statuses.status !== 'ok') {
      this.skip(result, 'mail-import', ownerId, 'status file', statuses)
      return
    }
    const stale = Object.keys(statuses.value).filter((id) => !keptIds.has(id))
    if (stale.length === 0) return
    await deps.mailStatuses.removeStatuses(ownerId, stale)
    for (const configId of stale) {
      result.statuses++
      deps.logger.info('Orphan mail-import status removed: its account is gone', { ownerId, accountId: configId })
    }
  }

  private skip(result: OrphanSweepResult, kind: string, ownerId: string, what: string, state: { status: string; error?: unknown }): void {
    result.skippedOwners++
    this.deps.logger.warn('Orphan sweep skipped an owner: a file could not be read, so nothing is proven missing', {
      module: kind,
      ownerId,
      file: what,
      state: state.status,
      reason: state.error === undefined ? 'content rejected by validation' : reasonOf(state.error),
    })
  }
}
