// GitSyncEngine — runs one fetch/merge/push cycle for one vault's git remote.
//
// On a merge conflict, the working tree is deliberately left with conflict
// markers (no `git merge --abort`) — Slatebase's own markdown editor can
// already open and edit the conflicted file directly, so the user resolves
// it the same way they'd resolve any git conflict, and the next scheduled
// run picks up where they left off once they commit the resolution.

import { join } from 'node:path'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import type { ILogger } from '../logger/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IGitSyncConfigStore } from './config-store.js'
import type { IGitSyncStatusStore } from './status-store.js'
import type { IGitCli } from './git-cli.js'
import { resolveConfigConflicts } from './config-conflicts.js'
import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { GitAuthContext, GitSyncResult } from './types.js'
import { GitSyncRemoteNotFoundError } from './errors.js'
import { checkGitRemoteUrl } from './remote-url.js'

export const GIT_SYNC_SECRET_MODULE_ID = 'git-sync'
const GITIGNORE_BLOCK_START = '# >>> slatebase managed (do not edit) >>>'
const GITIGNORE_BLOCK_END = '# <<< slatebase managed <<<'
/**
 * Vault-specific settings (`.slatebase/config.json`, property type options, the spellcheck word list, Obsidian config/themes/plugins)
 * are synced; per-instance data (trash, versions, link-index cache) and per-device state
 * (the open-tabs layout in workspace.json and workspace-mobile.json; the saved layouts in workspaces.json are vault-wide and synced) are not. Plugin `data.json` is synced so plugin settings follow the vault. `.slatebase/*` rather than
 * `.slatebase/` because git cannot re-include a file inside an excluded directory.
 */
const MANAGED_GITIGNORE_LINES = [
  '.slatebase/*',
  '!.slatebase/config.json',
  '!.slatebase/property-types.json',
  '!.slatebase/spellcheck-words.json',
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
]
/** Synthetic actor identity used for realtime events published by the background sync job (no browser session is involved). */
const GIT_SYNC_ACTOR = { userId: 'system:git-sync', username: 'Git-Sync' }

export interface GitSyncRunOutcome {
  result: GitSyncResult
  error?: string
  conflictFiles?: string[]
  /** Files brought in by the merge (only set on a `success` result that actually merged something). */
  pulledFiles?: number
  /** Files committed locally and pushed (only set on a `success` result). */
  pushedFiles?: number
}

/** What `git fetch <remote> <branch>` says when the branch does not exist (empty or brand-new remote). */
const EMPTY_REMOTE_FETCH_ERROR = /couldn't find remote ref/i

/** Conflict markers as git writes them into the working tree — `<<<<<<<`/`>>>>>>>` at the start of a line. */
function hasConflictMarkers(content: string): boolean {
  return content.split('\n').some((line) => line.startsWith('<<<<<<< ') || line.startsWith('>>>>>>> '))
}

/** Internal git remote name, derived from the config id — never the user-facing free-text `name`. */
export function gitRemoteNameFor(remoteId: string): string {
  return `slatebase-${remoteId}`
}

export interface IGitSyncEngine {
  runOne(vaultId: string, remoteId: string): Promise<GitSyncRunOutcome>
}

/**
 * Fire-and-forget activity recorder, injected only when the `activity-timeline`
 * feature is enabled. Same optional-hook shape as the MCP tool-handlers and
 * trashRoutes: a failure here never fails the sync (recording is a side effect).
 */
export type RecordSyncActivityHook = (
  vaultId: string,
  event: { remoteName: string; pulledFiles: number; pushedFiles: number },
) => void

/** What the engine needs from {@link SyncSideEffects}; an interface so tests can fake it. */
export interface ISyncSideEffects {
  apply(vaultId: string, cwd: string, fromRef: string | null, toRef: string): Promise<unknown>
}

export class GitSyncEngine implements IGitSyncEngine {
  private readonly locks = new KeyedMutex()

  constructor(
    private readonly gitCli: IGitCli,
    private readonly vaultRegistry: IVaultRegistry,
    private readonly configStore: IGitSyncConfigStore,
    private readonly statusStore: IGitSyncStatusStore,
    private readonly secretStore: IModuleSecretStore,
    private readonly dataDir: string,
    private readonly logger: ILogger,
    private readonly eventBus?: IEventBus,
    private readonly accessControl?: IVaultAccessControl,
    private readonly recordActivity?: RecordSyncActivityHook,
    private readonly sideEffects?: ISyncSideEffects,
  ) {}

  /**
   * Runs one sync cycle for `remoteId`. Serialized per vault (via a
   * per-vaultId mutex) since every remote of a vault shares the same
   * working directory/branch — two remotes syncing concurrently would
   * race on the same git commands.
   */
  async runOne(vaultId: string, remoteId: string): Promise<GitSyncRunOutcome> {
    return this.locks.runExclusive(vaultId, () => this.runOneUnlocked(vaultId, remoteId))
  }

  private async runOneUnlocked(vaultId: string, remoteId: string): Promise<GitSyncRunOutcome> {
    const vaultEntry = this.vaultRegistry.findById(vaultId)
    if (!vaultEntry) {
      throw new GitSyncRemoteNotFoundError(vaultId, remoteId)
    }

    const remote = await this.configStore.getRemote(vaultId, remoteId)
    if (!remote) {
      throw new GitSyncRemoteNotFoundError(vaultId, remoteId)
    }

    const vaultData = await this.configStore.getVaultData(vaultId)
    const cwd = vaultEntry.storagePath
    const remoteName = gitRemoteNameFor(remoteId)

    // Remotes saved before the URL policy existed are checked again here, so a
    // local path or `file://` URL stored earlier never reaches `git`.
    const urlProblem = checkGitRemoteUrl(remote.remoteUrl)
    if (urlProblem !== null) {
      this.logger.warn('Git-sync: remote URL refused by policy, skipping run', { vaultId, remoteId, reason: urlProblem })
      return this.finish(vaultId, remoteId, { result: 'error', error: urlProblem })
    }

    try {
      // A previous run may have left the working tree mid-merge with conflict
      // markers. If those markers are still there, the user hasn't actually
      // resolved anything yet — proceeding would have `commitAll()` stage and
      // commit the raw `<<<<<<<`/`>>>>>>>` markers as if they were real content
      // and push that. Bail out again (same conflict, nothing attempted) until
      // the file is genuinely clean.
      const isRepo = await this.gitCli.isRepo(cwd)
      let resumedMerge = false
      if (isRepo) {
        const priorConflicts = await this.gitCli.conflictedFiles(cwd)
        if (priorConflicts.length > 0) {
          const stillConflicted = await this.filesWithConflictMarkers(cwd, priorConflicts)
          if (stillConflicted.length > 0) {
            this.logger.info('Git-sync: previous conflict not yet resolved in the working tree, skipping run', {
              vaultId, remoteId, conflictFiles: stillConflicted,
            })
            return this.finish(vaultId, remoteId, { result: 'conflict', conflictFiles: stillConflicted })
          }
          // All previously-conflicted files are clean now — commitAll() below
          // will stage the resolution and conclude the in-progress merge.
          resumedMerge = true
        }
      }

      const credential = await this.secretStore.getSecret(vaultId, GIT_SYNC_SECRET_MODULE_ID, remoteId)
      if (credential === null) {
        return this.finish(vaultId, remoteId, { result: 'error', error: 'No credential stored for this remote' })
      }
      const auth: GitAuthContext = remote.authMethod === 'https-token'
        ? { method: 'https-token', token: credential }
        : { method: 'ssh-key', privateKey: credential, knownHostsPath: this.knownHostsPathFor(remoteId) }

      if (!isRepo) {
        await this.gitCli.init(cwd, vaultData.branch)
      }
      await this.gitCli.configureIdentity(cwd)
      await this.ensureGitignore(cwd)
      await this.gitCli.remoteAddOrSetUrl(cwd, remoteName, remote.remoteUrl)

      // Commit any local changes (including the .gitignore we may have just written) first.
      const preCommitHead = await this.gitCli.getHead(cwd)
      await this.gitCli.commitAll(cwd, 'Slatebase sync: local changes')
      const postCommitHead = await this.gitCli.getHead(cwd)
      const pushedFiles = postCommitHead && postCommitHead !== preCommitHead
        ? (await this.gitCli.diffNameOnly(cwd, preCommitHead, postCommitHead)).length
        : 0

      // The merge the user just finished by hand brought remote files onto disk in an earlier
      // run that stopped at the conflict. Give them the side effects now (HEAD was our side).
      // Known limits: the diff also holds the user's own edits made since the conflict (they get a version
      // and an event once more); no `sync.completed` summary is recorded for it; and a merge concluded in a
      // terminal leaves no conflicted files, so `resumedMerge` stays false.
      // shortcut: no pulled-file count here, upgrade if the timeline needs a summary for resumed merges.
      if (resumedMerge && preCommitHead && postCommitHead && postCommitHead !== preCommitHead) {
        await this.applySideEffects(vaultId, remoteId, cwd, preCommitHead, postCommitHead)
        await this.publishVaultChange(vaultId)
      }

      let fetched = true
      try {
        await this.gitCli.fetch(cwd, remoteName, vaultData.branch, auth)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // Only "the branch does not exist there" means an empty/new remote. Any other failure
        // (bad token, network, DNS) must surface, not pass as a successful sync.
        if (!EMPTY_REMOTE_FETCH_ERROR.test(message)) throw error
        fetched = false
        this.logger.warn('Git-sync fetch found no such branch, assuming empty/new remote and proceeding to push', {
          vaultId, remoteId, message,
        })
      }

      let pulledFiles = 0
      if (fetched) {
        const preMergeHead = postCommitHead
        let mergeResult = await this.gitCli.mergeNoEdit(cwd, remoteName, vaultData.branch)
        if (mergeResult === 'conflict') {
          // Obsidian's JSON config files are merged key by key; anything else stays as git wrote it.
          const allConflicts = await this.gitCli.conflictedFiles(cwd)
          const resolved = await resolveConfigConflicts({ gitCli: this.gitCli, cwd, conflictFiles: allConflicts, logger: this.logger, vaultId })
          const conflictFiles = allConflicts.filter((file) => !resolved.includes(file))
          if (conflictFiles.length > 0) {
            this.logger.warn('Git-sync merge conflict, leaving conflict markers for manual resolution', {
              vaultId, remoteId, conflictFiles, resolvedAutomatically: resolved,
            })
            // The clean part of the merge is already on disk: refresh open file trees.
            await this.publishVaultChange(vaultId)
            return this.finish(vaultId, remoteId, { result: 'conflict', conflictFiles })
          }
          await this.gitCli.concludeMerge(cwd, 'Slatebase sync: merge (config conflicts resolved automatically)')
          mergeResult = 'merged'
        }
        // Notify open sessions their file tree may be stale — but only when the
        // merge actually brought in remote changes, not on every no-op poll.
        if (mergeResult === 'merged') {
          const postMergeHead = await this.gitCli.getHead(cwd)
          if (postMergeHead) {
            pulledFiles = (await this.gitCli.diffNameOnly(cwd, preMergeHead, postMergeHead)).length
            // Trash, versions, per-file activity and link index for what the merge changed
            // on disk. Never throws; runs before the tree-refresh event so clients see the result.
            await this.applySideEffects(vaultId, remoteId, cwd, preMergeHead, postMergeHead)
          }
          await this.publishVaultChange(vaultId)
        }
      }

      // A vault with nothing committable yet (e.g. brand new/empty) never
      // creates a first commit, so `refs/heads/<branch>` doesn't exist —
      // pushing it would fail with "src refspec ... does not match any".
      if (!(await this.gitCli.hasCommits(cwd))) {
        this.logger.info('Git-sync: nothing to push yet (no commits in repo)', { vaultId, remoteId })
        return this.finish(vaultId, remoteId, { result: 'success', pulledFiles: 0, pushedFiles: 0 })
      }

      await this.gitCli.push(cwd, remoteName, vaultData.branch, auth)

      // Record one sync.completed event — only when the merge actually brought
      // something in (pulledFiles > 0). A pure push (pulledFiles = 0) reflects
      // local edits already tracked as note.edited/created and is not a
      // remote-originated change, so it writes no event (L3). Fire-and-forget:
      // injected only when the activity-timeline feature is enabled.
      if (pulledFiles > 0) {
        this.recordActivity?.(vaultId, { remoteName: remote.name, pulledFiles, pushedFiles })
      }

      this.logger.info('Git-sync run succeeded', { vaultId, remoteId, pulledFiles, pushedFiles })
      return this.finish(vaultId, remoteId, { result: 'success', pulledFiles, pushedFiles })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Git-sync run failed', { vaultId, remoteId, message })
      return this.finish(vaultId, remoteId, { result: 'error', error: message })
    }
  }

  /** Runs the pull side effects; a failure here never fails the sync (R5). */
  private async applySideEffects(vaultId: string, remoteId: string, cwd: string, fromRef: string | null, toRef: string): Promise<void> {
    if (!this.sideEffects) return
    try {
      await this.sideEffects.apply(vaultId, cwd, fromRef, toRef)
    } catch (error) {
      // Defensive: apply() is built never to throw.
      this.logger.warn('Git-sync side effects failed', { vaultId, remoteId, message: error instanceof Error ? error.message : String(error) })
    }
  }

  private async finish(vaultId: string, remoteId: string, outcome: GitSyncRunOutcome): Promise<GitSyncRunOutcome> {
    await this.statusStore.setStatus(vaultId, {
      remoteId,
      lastRunAt: new Date().toISOString(),
      lastResult: outcome.result,
      lastError: outcome.error ?? null,
      conflictFiles: outcome.conflictFiles ?? [],
      lastPulledFiles: outcome.pulledFiles ?? null,
      lastPushedFiles: outcome.pushedFiles ?? null,
    })
    return outcome
  }

  /** Of the given (previously conflicted) files, returns those that still contain conflict markers on disk. A file that no longer exists is treated as resolved (e.g. resolved by deleting it). */
  private async filesWithConflictMarkers(cwd: string, files: string[]): Promise<string[]> {
    const stillConflicted: string[] = []
    for (const file of files) {
      try {
        const content = await readFile(join(cwd, file), 'utf-8')
        if (hasConflictMarkers(content)) {
          stillConflicted.push(file)
        }
      } catch (error) {
        if (!isNodeError(error) || error.code !== 'ENOENT') throw error
      }
    }
    return stillConflicted
  }

  /**
   * Publishes a vault:change event so open sessions refresh their file tree.
   * Unlike API-triggered changes, there's no browser session to exclude —
   * every user with access to the vault should be notified. The changed path
   * is the vault root since a merge can touch an arbitrary set of files.
   */
  private async publishVaultChange(vaultId: string): Promise<void> {
    if (!this.eventBus) return

    const target = this.accessControl
      ? { kind: 'users' as const, userIds: await this.accessControl.getUsersWithAccess(vaultId) }
      : { kind: 'broadcast' as const }

    this.eventBus.publish({
      type: 'vault:change',
      payload: { vaultId, action: 'saved', path: '/', ...GIT_SYNC_ACTOR },
      target,
    })
  }

  private knownHostsPathFor(remoteId: string): string {
    return join(this.dataDir, 'git-sync', 'known-hosts', `${remoteId}.txt`)
  }

  private async ensureGitignore(cwd: string): Promise<void> {
    const gitignorePath = join(cwd, '.gitignore')
    let existingLines: string[] = []
    try {
      existingLines = (await readFile(gitignorePath, 'utf-8')).split('\n')
    } catch (error) {
      if (!isNodeError(error) || error.code !== 'ENOENT') throw error
    }

    const next = applyManagedGitignoreBlock(existingLines)
    if (next === existingLines.join('\n')) return

    await mkdir(cwd, { recursive: true })
    await writeFile(gitignorePath, next, 'utf-8')
  }
}

/**
 * Returns the `.gitignore` content with Slatebase's managed block inserted or refreshed.
 * User lines outside the block are kept.
 * Output is deterministic so every instance converges on identical content.
 */
function applyManagedGitignoreBlock(existingLines: string[]): string {
  const userLines: string[] = []
  let insideBlock = false
  for (const raw of existingLines) {
    const line = raw.replace(/\r$/, '')
    if (line === GITIGNORE_BLOCK_START) { insideBlock = true; continue }
    if (insideBlock) {
      if (line === GITIGNORE_BLOCK_END) insideBlock = false
      continue
    }
    userLines.push(line)
  }
  while (userLines.length > 0 && userLines[userLines.length - 1] === '') userLines.pop()

  const block = [GITIGNORE_BLOCK_START, ...MANAGED_GITIGNORE_LINES, GITIGNORE_BLOCK_END]
  return [...userLines, ...(userLines.length > 0 ? [''] : []), ...block, ''].join('\n')
}
