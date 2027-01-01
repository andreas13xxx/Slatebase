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
// start, so no create is in flight; the grace time and a re-check inside the store lock are further guards.
// An account of a mail import whose target vault was deleted is NOT an orphan: that is deliberately kept
// (switched off) so the user can point it at another vault.
//
// Mass-delete guards (a wrong volume or a partial restore must not wipe accounts): a missing secrets file only
// counts when the `module-secrets` root exists and is readable; and a run that would remove ALL accounts of an
// owner, or of the whole instance, removes none of them and logs a warning with the count.

import type { ILogger } from '../logger/index.js'
import type { IInspectableModuleSecretStore } from '../shared-secrets/index.js'
import type { ICalendarAccountStore } from '../calendar/account-store.js'
import type { IMailImportConfigStore } from '../mail-import/config-store.js'
import type { IMailImportStatusStore } from '../mail-import/status-store.js'
import type { IImportedMessageStore } from '../mail-import/imported-message-store.js'
import type { JsonFileInspection } from '../shared/json-file-store.js'
import type { MailImportConfig } from '../mail-import/types.js'

/** Accounts younger than this are never removed: their create may still be storing the secret. */
export const ORPHAN_SWEEP_GRACE_MS = 10 * 60 * 1000

/** What one sweep removed. */
export interface OrphanSweepResult {
  calendarAccounts: number
  mailAccounts: number
  secrets: number
  statuses: number
  /** Owners skipped because a file could not be read or parsed, or the secrets root was missing. */
  skippedOwners: number
  /** Owners (or whole modules) whose accounts were kept because the sweep would have removed all of them. */
  guardedOwners: number
}

export interface IOrphanAccountSweep {
  /**
   * Removes provably orphaned calendar and mail-import data; never throws for a single bad owner.
   * Must run before any writer (routes, schedulers, OAuth callbacks) starts: it decides on a snapshot and only
   * re-checks the secret inside the account lock, it does not stop a concurrent create.
   */
  run(): Promise<OrphanSweepResult>
}

export interface OrphanAccountSweepDeps {
  calendarAccounts: Pick<ICalendarAccountStore, 'listOwnerIds' | 'inspectOwner' | 'removeAccounts'>
  mailConfigs: Pick<IMailImportConfigStore, 'listOwnerIdsWithConfigs' | 'inspectOwner' | 'removeConfigs'>
  mailStatuses: Pick<IMailImportStatusStore, 'inspectOwner' | 'removeStatuses'>
  mailImported: Pick<IImportedMessageStore, 'clear'>
  secrets: Pick<IInspectableModuleSecretStore, 'inspectSecretIds' | 'inspectRoot' | 'deleteSecret'>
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

/** What to do for one owner of one module, decided before anything is removed. */
interface OwnerPlan<A extends AccountLike> {
  ownerId: string
  accounts: A[]
  /** Accounts without a secret, past the grace time. */
  orphans: A[]
  /** Secret entries without an account (empty when the secrets file is missing). */
  orphanSecretIds: string[]
}

/** The parts of a module (calendar or mail import) the sweep needs. */
interface ModuleSpec<A extends AccountLike> {
  kind: 'calendar' | 'mail-import'
  moduleId: string
  listOwnerIds(): Promise<string[]>
  inspectAccounts(ownerId: string): Promise<JsonFileInspection<A[]>>
  removeAccounts(ownerId: string, ids: string[], confirm: (id: string) => Promise<boolean>): Promise<string[]>
  /** Extra log fields of a removed account (mail: the vault). */
  describe(account: A): Record<string, unknown>
  /** Called after an owner's accounts were handled; `keptIds` are the ones still in the file. */
  afterOwner?(ownerId: string, removed: A[], keptIds: Set<string>): Promise<void>
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class OrphanAccountSweep implements IOrphanAccountSweep {
  constructor(private readonly deps: OrphanAccountSweepDeps) {}

  async run(): Promise<OrphanSweepResult> {
    const result: OrphanSweepResult = { calendarAccounts: 0, mailAccounts: 0, secrets: 0, statuses: 0, skippedOwners: 0, guardedOwners: 0 }
    const { deps } = this

    await this.sweepModule(result, {
      kind: 'calendar',
      moduleId: deps.calendarSecretModuleId,
      listOwnerIds: () => deps.calendarAccounts.listOwnerIds(),
      inspectAccounts: (ownerId) => deps.calendarAccounts.inspectOwner(ownerId),
      removeAccounts: (ownerId, ids, confirm) => deps.calendarAccounts.removeAccounts(ownerId, ids, confirm),
      describe: () => ({}),
    })

    await this.sweepModule<MailImportConfig>(result, {
      kind: 'mail-import',
      moduleId: deps.mailSecretModuleId,
      listOwnerIds: () => deps.mailConfigs.listOwnerIdsWithConfigs(),
      inspectAccounts: (ownerId) => deps.mailConfigs.inspectOwner(ownerId),
      removeAccounts: (ownerId, ids, confirm) => deps.mailConfigs.removeConfigs(ownerId, ids, confirm),
      describe: (account) => ({ vaultId: account.vaultId }),
      afterOwner: async (ownerId, removed, keptIds) => {
        // The import memory of a removed account is only a cache of Message-IDs: losing the cleanup is harmless.
        for (const account of removed) {
          try {
            await deps.mailImported.clear(ownerId, account.id)
          } catch (error) {
            deps.logger.warn('Import memory of a removed orphan account could not be cleared', { ownerId, accountId: account.id, reason: reasonOf(error) })
          }
        }
        await this.sweepStatuses(result, ownerId, keptIds)
      },
    })

    if (result.calendarAccounts + result.mailAccounts + result.secrets + result.statuses > 0 || result.skippedOwners > 0 || result.guardedOwners > 0) {
      deps.logger.info('Orphan account sweep finished', { ...result })
    }
    return result
  }

  private async sweepModule<A extends AccountLike>(result: OrphanSweepResult, spec: ModuleSpec<A>): Promise<void> {
    const plans: OwnerPlan<A>[] = []
    for (const ownerId of await spec.listOwnerIds()) {
      try {
        const plan = await this.plan(result, spec, ownerId)
        if (plan) plans.push(plan)
      } catch (error) {
        result.skippedOwners++
        this.deps.logger.warn('Orphan sweep failed to inspect an owner; left unchanged', { module: spec.kind, ownerId, reason: reasonOf(error) })
      }
    }

    // Guards against mass deletion: all accounts of the instance, or of one owner, without a secret.
    const total = plans.reduce((n, p) => n + p.accounts.length, 0)
    const candidates = plans.reduce((n, p) => n + p.orphans.length, 0)
    const wholeInstance = candidates > 0 && candidates === total && plans.length > 1
    if (wholeInstance) {
      this.deps.logger.warn('Orphan sweep kept all accounts: it would have removed every account of this module', { module: spec.kind, accounts: total })
    }
    for (const plan of plans) {
      try {
        let orphans = plan.orphans
        if (wholeInstance) {
          result.guardedOwners++
          orphans = []
        } else if (orphans.length > 0 && orphans.length === plan.accounts.length) {
          result.guardedOwners++
          this.deps.logger.warn('Orphan sweep kept all accounts of an owner: it would have removed every one of them', { module: spec.kind, ownerId: plan.ownerId, accounts: orphans.length })
          orphans = []
        }
        await this.execute(result, spec, plan, orphans)
      } catch (error) {
        result.skippedOwners++
        this.deps.logger.warn('Orphan sweep failed for an owner; left unchanged', { module: spec.kind, ownerId: plan.ownerId, reason: reasonOf(error) })
      }
    }
  }

  /** Reads both sides for one owner and decides what is orphaned; null when nothing can be proven. */
  private async plan<A extends AccountLike>(result: OrphanSweepResult, spec: ModuleSpec<A>, ownerId: string): Promise<OwnerPlan<A> | null> {
    const { deps } = this
    const accounts = await spec.inspectAccounts(ownerId)
    if (accounts.status === 'missing') return null
    if (accounts.status !== 'ok') {
      this.skip(result, spec.kind, ownerId, 'account file', accounts)
      return null
    }
    const secrets = await deps.secrets.inspectSecretIds(ownerId, spec.moduleId)
    let secretIds: Set<string>
    if (secrets.status === 'ok') {
      secretIds = new Set(secrets.value)
    } else if (secrets.status === 'missing') {
      // No secrets file proves nothing while the whole secrets root is gone or unreadable (volume not mounted, partial restore).
      const root = await deps.secrets.inspectRoot()
      if (root.status !== 'ok') {
        this.skip(result, spec.kind, ownerId, 'secrets root', root)
        return null
      }
      secretIds = new Set()
    } else {
      this.skip(result, spec.kind, ownerId, 'secrets file', secrets)
      return null
    }

    const now = (deps.now ?? Date.now)()
    const graceMs = deps.graceMs ?? ORPHAN_SWEEP_GRACE_MS
    const orphans = accounts.value.filter((account) => {
      if (secretIds.has(account.id)) return false
      const created = Date.parse(account.createdAt)
      // An unparsable creation time cannot prove the account is old: keep it.
      return !Number.isNaN(created) && now - created >= graceMs
    })
    const accountIds = new Set(accounts.value.map((a) => a.id))
    const orphanSecretIds = [...secretIds].filter((id) => !accountIds.has(id))
    return { ownerId, accounts: accounts.value, orphans, orphanSecretIds }
  }

  private async execute<A extends AccountLike>(result: OrphanSweepResult, spec: ModuleSpec<A>, plan: OwnerPlan<A>, orphans: A[]): Promise<void> {
    const { deps } = this
    const { ownerId } = plan
    const removedAccounts: A[] = []

    if (orphans.length > 0) {
      // Re-checked inside the account lock: drop an id only if it still has no secret.
      const removedIds = await spec.removeAccounts(ownerId, orphans.map((a) => a.id), (id) => this.stillWithoutSecret(ownerId, spec.moduleId, id))
      for (const account of orphans.filter((a) => removedIds.includes(a.id))) {
        removedAccounts.push(account)
        if (spec.kind === 'calendar') result.calendarAccounts++
        else result.mailAccounts++
        // Logged right after the account file changed, before any follow-up cleanup can fail.
        deps.logger.info('Orphan account removed: its secret is missing', { module: spec.kind, ownerId, accountId: account.id, ...spec.describe(account) })
      }
    }

    for (const secretId of plan.orphanSecretIds) {
      try {
        await deps.secrets.deleteSecret(ownerId, spec.moduleId, secretId)
        result.secrets++
        deps.logger.info('Orphan secret removed: its account is gone', { module: spec.kind, ownerId, accountId: secretId })
      } catch (error) {
        deps.logger.warn('Orphan secret could not be removed', { module: spec.kind, ownerId, accountId: secretId, reason: reasonOf(error) })
      }
    }

    const removedIds = new Set(removedAccounts.map((a) => a.id))
    await spec.afterOwner?.(ownerId, removedAccounts, new Set(plan.accounts.filter((a) => !removedIds.has(a.id)).map((a) => a.id)))
  }

  /** True only while the account provably has no secret (a missing file counts only with a readable root). */
  private async stillWithoutSecret(ownerId: string, moduleId: string, accountId: string): Promise<boolean> {
    const secrets = await this.deps.secrets.inspectSecretIds(ownerId, moduleId)
    if (secrets.status === 'ok') return !secrets.value.includes(accountId)
    if (secrets.status === 'missing') return (await this.deps.secrets.inspectRoot()).status === 'ok'
    return false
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
      reason: state.status === 'missing' ? 'directory is missing' : state.error === undefined ? 'content rejected by validation' : reasonOf(state.error),
    })
  }
}
