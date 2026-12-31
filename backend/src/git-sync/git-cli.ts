// GitCli — thin wrapper around the native `git` binary (shell-out).
//
// Security notes:
// - Always uses execFile with an argument array, never a shell string —
//   remote URLs and branch names are user input and must never be
//   interpolated into a shell command.
// - HTTPS credentials are never placed in argv or in the remote URL (both
//   are visible to other local users via `ps`/`/proc`). Instead, a
//   short-lived GIT_ASKPASS script reads the token from an environment
//   variable scoped to that single `git` invocation.
// - SSH private keys are written to a per-run temp file (mode 0600) deleted
//   in a `finally` block, and host keys are pinned to a per-remote
//   known_hosts file that persists across runs (TOFU, not reset every time).

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, writeFile, rm, mkdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { GitCommandFailedError } from './errors.js'
import type { GitAuthContext } from './types.js'

const execFileAsync = promisify(execFile)

const GIT_TIMEOUT_MS = 2 * 60 * 1000
const SYNC_AUTHOR_NAME = 'Slatebase Sync'
const SYNC_AUTHOR_EMAIL = 'sync@slatebase.local'

/**
 * Askpass script: git invokes it as `<script> "Username for '<url>': "` and
 * `<script> "Password for '<url>': "`. It never receives the token as an
 * argument — it reads it from its own environment (SLATEBASE_GIT_TOKEN),
 * inherited only for this one `git` invocation.
 */
const ASKPASS_SCRIPT = `#!/bin/sh
case "$1" in
  Username*) printf '%s' "slatebase-sync" ;;
  *) printf '%s' "$SLATEBASE_GIT_TOKEN" ;;
esac
`

function shellQuoteSingle(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * Config overrides prepended to *every* `git` invocation (before the
 * subcommand, which is where `-c` has to sit).
 *
 * `core.symlinks=false` makes git check symlinks out as regular files whose
 * content is the link target instead of materializing real links in the
 * worktree. A vault is a directory the API serves files from, and a symlink
 * merged in from a hostile or compromised remote (`notes/x -> ../..`) would
 * otherwise point straight at the sibling `sessions/` and `users/`
 * directories under the same data dir. Nothing is lost for legitimate repos —
 * the entry still round-trips as a symlink on push.
 *
 * Deliberately passed via `-c` rather than written with `git config` in
 * `init()`: the latter only ever reaches repos Slatebase initialized itself
 * and would leave pre-existing working copies unprotected.
 */
const GLOBAL_CONFIG_ARGS = ['-c', 'core.symlinks=false']

export const CONFLICT_STATUS_CODES = new Set(['UU', 'AA', 'DD', 'AU', 'UA', 'UD', 'DU'])

/** Git's well-known empty-tree object hash — valid in every repository, used to diff a ref against "nothing" (e.g. a repo's very first commit). */
const EMPTY_TREE_HASH = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

/** One file touched between two commits (`git diff --name-status`). */
export interface GitFileChange {
  /** A = added, M = modified (incl. type change), D = deleted, R = renamed (copies count as A). */
  status: 'A' | 'M' | 'D' | 'R'
  /** Path after the change (the new path for a rename). */
  path: string
  /** Previous path. Present only for `R`. */
  oldPath?: string
}

export interface IGitCli {
  isRepo(cwd: string): Promise<boolean>
  init(cwd: string, initialBranch: string): Promise<void>
  configureIdentity(cwd: string): Promise<void>
  remoteAddOrSetUrl(cwd: string, remoteName: string, url: string): Promise<void>
  hasUncommittedChanges(cwd: string): Promise<boolean>
  hasCommits(cwd: string): Promise<boolean>
  commitAll(cwd: string, message: string): Promise<void>
  fetch(cwd: string, remoteName: string, branch: string, auth: GitAuthContext): Promise<void>
  mergeNoEdit(cwd: string, remoteName: string, branch: string): Promise<'merged' | 'up-to-date' | 'conflict'>
  conflictedFiles(cwd: string): Promise<string[]>
  push(cwd: string, remoteName: string, branch: string, auth: GitAuthContext): Promise<void>
  /** Current HEAD commit hash, or `null` if the repo/branch has no commits yet. */
  getHead(cwd: string): Promise<string | null>
  /** Names of files that differ between two commits. `fromRef: null` diffs against the empty tree (e.g. a fresh first commit). */
  diffNameOnly(cwd: string, fromRef: string | null, toRef: string): Promise<string[]>
  /** Files touched between two refs with their change kind; renames detected. `fromRef` null = empty tree. */
  diffNameStatus(cwd: string, fromRef: string | null, toRef: string): Promise<GitFileChange[]>
  /** Raw content of `file` at `ref` (binary-safe, at most 16 MB). `null` if it does not exist there or cannot be read. */
  showFileAt(cwd: string, ref: string, file: string): Promise<Buffer | null>
  /** Content of `file` in a conflicted merge: stage 1 = common base, 2 = ours, 3 = theirs. `null` if that side has no such file. */
  showStage(cwd: string, stage: 1 | 2 | 3, file: string): Promise<string | null>
  /** Stages `file` as it is in the working tree (marks a conflict as resolved). */
  stageFile(cwd: string, file: string): Promise<void>
  /** Concludes a merge whose conflicts are all resolved and staged. Commits even if the result equals HEAD (a merge commit must exist, or MERGE_HEAD stays and blocks the next merge). */
  concludeMerge(cwd: string, message: string): Promise<void>
  /** Unix time (seconds) of the newest commit at `ref` that touched `file`; 0 if there is none. */
  lastChangeTime(cwd: string, ref: string, file: string): Promise<number>
}

export class GitCli implements IGitCli {
  /**
   * Checks for a `.git` literally inside `cwd` — deliberately NOT
   * `git rev-parse --is-inside-work-tree`, which walks up parent
   * directories and reports `true` as soon as `cwd` is merely nested under
   * *any* repository. A vault folder living inside an unrelated outer repo
   * (e.g. Slatebase's own project checkout, when its data directory isn't
   * gitignored) would then look "already initialized", skip `init()`, and
   * every subsequent command would silently operate on that OUTER repo
   * instead — this happened for real and corrupted the host project's own
   * git history. Requiring `.git` to exist exactly at `cwd` guarantees
   * `init()` always creates a properly isolated nested repo there instead.
   */
  async isRepo(cwd: string): Promise<boolean> {
    try {
      await stat(join(cwd, '.git'))
      return true
    } catch {
      return false
    }
  }

  async init(cwd: string, initialBranch: string): Promise<void> {
    // `git init --initial-branch` needs git >= 2.28. Pointing HEAD at the
    // target branch's ref directly works on any git version and is safe
    // before the first commit exists (HEAD is just a symbolic ref until then).
    await this.run(cwd, ['init'])
    await this.run(cwd, ['symbolic-ref', 'HEAD', `refs/heads/${initialBranch}`])
  }

  async configureIdentity(cwd: string): Promise<void> {
    await this.run(cwd, ['config', 'user.name', SYNC_AUTHOR_NAME])
    await this.run(cwd, ['config', 'user.email', SYNC_AUTHOR_EMAIL])
  }

  async remoteAddOrSetUrl(cwd: string, remoteName: string, url: string): Promise<void> {
    try {
      await this.run(cwd, ['remote', 'add', remoteName, url])
    } catch {
      await this.run(cwd, ['remote', 'set-url', remoteName, url])
    }
  }

  async hasUncommittedChanges(cwd: string): Promise<boolean> {
    const { stdout } = await this.run(cwd, ['status', '--porcelain=v1'])
    return stdout.trim().length > 0
  }

  async hasCommits(cwd: string): Promise<boolean> {
    try {
      await this.run(cwd, ['rev-parse', '--verify', 'HEAD'])
      return true
    } catch {
      return false
    }
  }

  async commitAll(cwd: string, message: string): Promise<void> {
    await this.run(cwd, ['add', '-A'])
    if (!(await this.hasUncommittedChanges(cwd))) return
    await this.run(cwd, ['commit', '-m', message])
  }

  async fetch(cwd: string, remoteName: string, branch: string, auth: GitAuthContext): Promise<void> {
    await this.runWithAuth(cwd, ['fetch', remoteName, branch], auth)
  }

  async mergeNoEdit(cwd: string, remoteName: string, branch: string): Promise<'merged' | 'up-to-date' | 'conflict'> {
    try {
      // --allow-unrelated-histories: a fresh vault gets its own root commit (the
      // generated .gitignore) before the first fetch, so it shares no history
      // with an already-populated remote. Overlapping files surface as conflicts.
      const { stdout } = await this.run(cwd, ['merge', '--no-edit', '--allow-unrelated-histories', `${remoteName}/${branch}`])
      return /already up to date/i.test(stdout) ? 'up-to-date' : 'merged'
    } catch (error) {
      const conflicts = await this.conflictedFiles(cwd)
      if (conflicts.length > 0) return 'conflict'
      throw error
    }
  }

  async conflictedFiles(cwd: string): Promise<string[]> {
    // -z: paths come NUL-separated and unquoted. Without it git wraps a name with a space in
    // quotes ("a b.md"), which then matches no file on disk.
    const { stdout } = await this.run(cwd, ['status', '--porcelain=v1', '-z'])
    const entries = stdout.split('\0')
    const files: string[] = []
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i] ?? ''
      if (entry.length < 4) continue
      const statusCode = entry.slice(0, 2)
      if (CONFLICT_STATUS_CODES.has(statusCode)) files.push(entry.slice(3))
      // A rename/copy entry is followed by one more field: the original path.
      if (statusCode.includes('R') || statusCode.includes('C')) i++
    }
    return files
  }

  async push(cwd: string, remoteName: string, branch: string, auth: GitAuthContext): Promise<void> {
    // HEAD:refs/heads/<branch>, not the bare branch name: the local branch is fixed at init, so after the
    // configured branch is changed a bare name has no local ref ("src refspec does not match any").
    await this.runWithAuth(cwd, ['push', remoteName, `HEAD:refs/heads/${branch}`], auth)
  }

  async getHead(cwd: string): Promise<string | null> {
    try {
      const { stdout } = await this.run(cwd, ['rev-parse', 'HEAD'])
      return stdout.trim()
    } catch {
      return null
    }
  }

  async diffNameOnly(cwd: string, fromRef: string | null, toRef: string): Promise<string[]> {
    const { stdout } = await this.run(cwd, ['diff', '--name-only', fromRef ?? EMPTY_TREE_HASH, toRef])
    return stdout.split('\n').map((line) => line.trim()).filter((line) => line.length > 0)
  }

  async diffNameStatus(cwd: string, fromRef: string | null, toRef: string): Promise<GitFileChange[]> {
    // -z: NUL-separated, paths never quoted/escaped. core.quotepath would otherwise mangle umlauts.
    const { stdout } = await this.run(cwd, ['diff', '--name-status', '-z', '-M', fromRef ?? EMPTY_TREE_HASH, toRef])
    const parts = stdout.split('\0')
    const changes: GitFileChange[] = []
    let i = 0
    while (i < parts.length) {
      const code = parts[i++] ?? ''
      if (code === '') continue
      const letter = code.charAt(0)
      if (letter === 'R' || letter === 'C') {
        const oldPath = parts[i++]
        const path = parts[i++]
        if (oldPath === undefined || path === undefined) break
        changes.push(letter === 'R' ? { status: 'R', path, oldPath } : { status: 'A', path })
      } else {
        const path = parts[i++]
        if (path === undefined) break
        if (letter === 'A' || letter === 'D') changes.push({ status: letter, path })
        else changes.push({ status: 'M', path })
      }
    }
    return changes
  }

  async showFileAt(cwd: string, ref: string, file: string): Promise<Buffer | null> {
    try {
      const { stdout } = await execFileAsync('git', [...GLOBAL_CONFIG_ARGS, 'show', `${ref}:${file}`], {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
        maxBuffer: 16 * 1024 * 1024,
        encoding: 'buffer',
      })
      return stdout
    } catch {
      return null
    }
  }

  async showStage(cwd: string, stage: 1 | 2 | 3, file: string): Promise<string | null> {
    try {
      const { stdout } = await this.run(cwd, ['show', `:${stage}:${file}`])
      return stdout
    } catch {
      return null
    }
  }

  async stageFile(cwd: string, file: string): Promise<void> {
    await this.run(cwd, ['add', '--', file])
  }

  async concludeMerge(cwd: string, message: string): Promise<void> {
    await this.run(cwd, ['commit', '-m', message])
  }

  async lastChangeTime(cwd: string, ref: string, file: string): Promise<number> {
    try {
      const { stdout } = await this.run(cwd, ['log', '-1', '--format=%ct', ref, '--', file])
      const seconds = Number.parseInt(stdout.trim(), 10)
      return Number.isFinite(seconds) ? seconds : 0
    } catch {
      return 0
    }
  }

  // ─── Private ─────────────────────────────────────────────────────────────

  private async run(cwd: string, args: string[], extraEnv?: Record<string, string>): Promise<{ stdout: string; stderr: string }> {
    try {
      return await execFileAsync('git', [...GLOBAL_CONFIG_ARGS, ...args], {
        cwd,
        timeout: GIT_TIMEOUT_MS,
        // LC_ALL=C: output is parsed ("already up to date") and must not depend on the server locale.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...extraEnv },
        maxBuffer: 16 * 1024 * 1024,
      })
    } catch (error) {
      const stderr = error && typeof error === 'object' && 'stderr' in error ? String((error as { stderr: unknown }).stderr) : String(error)
      throw new GitCommandFailedError(args, stderr)
    }
  }

  private async runWithAuth(cwd: string, args: string[], auth: GitAuthContext): Promise<{ stdout: string; stderr: string }> {
    const tmpDir = await mkdtemp(join(tmpdir(), 'slatebase-git-sync-'))
    try {
      if (auth.method === 'https-token') {
        const askpassPath = join(tmpDir, 'askpass.sh')
        await writeFile(askpassPath, ASKPASS_SCRIPT, { mode: 0o700 })
        return await this.run(cwd, args, {
          GIT_ASKPASS: askpassPath,
          SLATEBASE_GIT_TOKEN: auth.token,
        })
      }

      const keyPath = join(tmpDir, 'id_key')
      // A key pasted into a browser <textarea> on Windows can pick up CRLF
      // line endings. OpenSSH's key parser is strict about PEM formatting
      // and rejects that with an opaque "error in libcrypto: unsupported"
      // rather than a clear "bad line ending" — normalize before writing.
      const normalizedKey = auth.privateKey.replace(/\r\n/g, '\n')
      const keyContent = normalizedKey.endsWith('\n') ? normalizedKey : `${normalizedKey}\n`
      await writeFile(keyPath, keyContent, { mode: 0o600 })
      await mkdir(dirname(auth.knownHostsPath), { recursive: true })

      const sshCommand = [
        'ssh',
        '-i', shellQuoteSingle(keyPath),
        '-o', 'IdentitiesOnly=yes',
        '-o', 'StrictHostKeyChecking=accept-new',
        '-o', `UserKnownHostsFile=${shellQuoteSingle(auth.knownHostsPath)}`,
      ].join(' ')

      return await this.run(cwd, args, { GIT_SSH_COMMAND: sshCommand })
    } finally {
      await rm(tmpDir, { recursive: true, force: true })
    }
  }
}
