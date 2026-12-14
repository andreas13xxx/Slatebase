/**
 * The built-in `obsidian://new` action (Obsidian 1.15): create a note, or add to an existing one,
 * optionally below a heading.
 *
 * A link can be sent by anyone and this one writes files. So nothing here runs on its own: the
 * caller shows {@link NewRequest} to the signed-in user first. The write itself goes through the
 * normal file API (`saveFile`), so the server still checks the session, the vault's write permission
 * and the path (no `..`, no `.git`, no symlink out of the vault) exactly as for an edit in the app.
 *
 * Semantics follow https://obsidian.md/help/Extending+Obsidian/Obsidian+URI and the 1.15.0/1.15.1
 * release notes. Not mapped: `path` (a file-system path means nothing in a browser), `paneType`,
 * `x-success` (a callback would be an open redirect) and merging YAML properties.
 *
 * @module deep-link/uriNew
 */

import type { IApiClient } from '../api'
import type { useTranslation } from '../i18n'
import { isSafeVaultPath, resolveVaultRef } from './deepLink'

/** Action name of the built-in. */
export const NEW_ACTION = 'new'

export type NewSpacing = 'auto' | 'newline' | 'inline'

/** A validated `obsidian://new` link. */
export interface NewRequest {
  /** Vault id or name from the link; `null` = the vault that is open. */
  vault: string | null
  /** Vault-relative path, always ending in `.md`. */
  path: string
  /** `create` makes a new file (never replaces one, unless `overwrite`). */
  mode: 'create' | 'append' | 'prepend'
  /** Section to add to; only with `append`/`prepend`. */
  heading: string | null
  spacing: NewSpacing
  overwrite: boolean
  silent: boolean
  content: string
  /** Take the content from the clipboard instead of `content`. */
  clipboard: boolean
}

/** A flag is on when its parameter is present, unless it says `false`. */
export function flag(params: Record<string, string>, key: string): boolean {
  return params[key] !== undefined && params[key]?.trim().toLowerCase() !== 'false'
}

/**
 * Same rule as the server's `isGitMetadataPath` (backend/src/vault): case-insensitive, trailing dots
 * and spaces ignored, an NTFS stream suffix after `:` ignored, and the 8.3 short name `git~1`.
 */
function hasGitSegment(path: string): boolean {
  return path.split(/[\\/]/).some((segment) => {
    const name = (segment.split(':')[0] ?? '').replace(/[. ]+$/, '').toLowerCase()
    return name === '.git' || name === 'git~1'
  })
}

/**
 * Validates the parameters of an `obsidian://new` link.
 *
 * @returns The request, or `null` when the link is unusable: no `file`/`name`, an unsafe path
 *   (`..`, absolute, `\`, `.git`, `%`), the unsupported `path` parameter, both `append` and `prepend`,
 *   an empty `heading` or an unknown `spacing`. `heading` without `append`/`prepend` appends (1.15.1).
 *   shortcut: `name` creates the note in the vault root, not in "Default location for new notes".
 */
export function parseNewRequest(params: Record<string, string>): NewRequest | null {
  if (params.path !== undefined) return null
  let raw = params.file
  if (raw === undefined || raw === '') {
    raw = params.name
    if (raw === undefined || raw === '' || raw.includes('/')) return null
  } else {
    raw = raw.replace(/^\//, '')
  }
  // The server decodes the path once more (`decodeURIComponent`), so `a%2Fb` would be written as
  // `a/b` while the dialog shows `a%2Fb`. A `%` is refused, so the dialog shows the real target.
  if (raw.includes('%')) return null
  const path = /\.md$/i.test(raw) ? raw : `${raw}.md`
  if (!isSafeVaultPath(path) || hasGitSegment(path)) return null

  const append = flag(params, 'append')
  const prepend = flag(params, 'prepend')
  if (append && prepend) return null
  let heading: string | null = null
  if (params.heading !== undefined) {
    heading = params.heading.trim()
    if (heading === '' || /[\r\n]/.test(heading)) return null
  }
  const mode = prepend ? 'prepend' : append || heading !== null ? 'append' : 'create'

  const spacing = params.spacing?.trim().toLowerCase() ?? 'auto'
  if (spacing !== 'auto' && spacing !== 'newline' && spacing !== 'inline') return null

  return {
    vault: params.vault ?? null,
    path,
    mode,
    heading,
    spacing,
    overwrite: mode === 'create' && flag(params, 'overwrite'),
    silent: flag(params, 'silent'),
    content: params.content ?? '',
    clipboard: flag(params, 'clipboard'),
  }
}

interface Line { text: string; start: number; next: number }

function scanLines(text: string): Line[] {
  const lines: Line[] = []
  let start = 0
  while (start < text.length) {
    const nl = text.indexOf('\n', start)
    const next = nl === -1 ? text.length : nl + 1
    lines.push({ text: text.slice(start, nl === -1 ? text.length : nl).replace(/\r$/, ''), start, next })
    start = next
  }
  return lines
}

/** Offset after the YAML front matter (0 when there is none). */
function frontMatterEnd(lines: Line[]): number {
  if (lines[0]?.text.trimEnd() !== '---') return 0
  for (let i = 1; i < lines.length; i++) {
    const t = lines[i]?.text.trimEnd()
    if (t === '---' || t === '...') return lines[i]?.next ?? 0
  }
  return 0
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// No lazy quantifier before a trailing-blank match: that was quadratic on long runs of spaces.
const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/

/** Strips spaces and tabs from the end in one pass (a `[ \t]+$` regex is quadratic on long runs). */
function trimEndBlank(text: string): string {
  let end = text.length
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
  return text.slice(0, end)
}

/** The heading text without the optional closing `#`s (`## Title ##` gives `Title`). */
function headingText(rest: string): string {
  const text = trimEndBlank(rest)
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  if (end < text.length && end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) return trimEndBlank(text.slice(0, end)).trim()
  return text.trim()
}

/**
 * Whether an HTML comment is still open at the end of `line`, given whether one was open at its start.
 * shortcut: `<!--` inside inline code counts as a comment start; upgrade with a real Markdown parser.
 */
function commentOpenAfter(line: string, open: boolean): boolean {
  let at = 0
  let isOpen = open
  for (;;) {
    const i = line.indexOf(isOpen ? '-->' : '<!--', at)
    if (i === -1) return isOpen
    isOpen = !isOpen
    at = i + (isOpen ? 3 : 4)
  }
}

/** ATX headings outside code fences, HTML comments and front matter: level, text, the line they sit on. */
function findHeadings(lines: Line[], from: number): Array<{ level: number; text: string; index: number }> {
  const found: Array<{ level: number; text: string; index: number }> = []
  let fence: string | null = null
  let inComment = false
  lines.forEach((line, index) => {
    if (line.start < from) return
    const f = FENCE_RE.exec(line.text)
    if (fence === null) {
      if (!inComment && f && !(f[1]?.startsWith('`') && f[2]?.includes('`'))) { fence = f[1] ?? null; return }
    } else {
      if (f && f[1]?.[0] === fence[0] && (f[1]?.length ?? 0) >= fence.length && (f[2] ?? '').trim() === '') fence = null
      return
    }
    const startedInComment = inComment
    inComment = commentOpenAfter(line.text, inComment)
    if (startedInComment) return
    const h = HEADING_RE.exec(trimEndBlank(line.text))
    if (h) found.push({ level: h[1]?.length ?? 1, text: headingText(h[2] ?? ''), index })
  })
  return found
}

/**
 * Adds `content` to a note.
 *
 * With `heading` the target is the section under the first heading with exactly that text (outside
 * code blocks): from the line after the heading to the next heading of the same or a higher level,
 * so sub-sections belong to it. Without `heading` it is the whole note, after the front matter.
 * `spacing`: `auto` leaves a blank line, `newline` starts a new line, `inline` adds no line break.
 * Line endings of the note (LF or CRLF) are kept.
 *
 * @returns The new text, or `null` when the heading does not exist (nothing may be written then).
 *   shortcut: the heading is matched case-sensitively and as plain text; setext headings are not seen.
 */
export function insertIntoNote(
  existing: string,
  content: string,
  mode: 'append' | 'prepend',
  heading: string | null,
  spacing: NewSpacing,
): string | null {
  const eol = existing.includes('\r\n') ? '\r\n' : '\n'
  const add = content.replace(/\r?\n/g, eol)
  const lines = scanLines(existing)
  let from = frontMatterEnd(lines)
  let to = existing.length
  if (heading !== null) {
    const headings = findHeadings(lines, from)
    const at = headings.findIndex((h) => h.text === heading)
    const hit = headings[at]
    if (!hit) return null
    from = lines[hit.index]?.next ?? existing.length
    const after = headings.slice(at + 1).find((h) => h.level <= hit.level)
    if (after) to = lines[after.index]?.start ?? to
  }
  let before = existing.slice(0, from)
  if (before !== '' && !before.endsWith('\n')) before += eol
  const region = existing.slice(from, to)
  const rest = existing.slice(to)
  const sep = spacing === 'auto' ? eol + eol : spacing === 'newline' ? eol : ''

  if (mode === 'append') {
    const core = region.trimEnd()
    const tail = region.slice(core.length)
    const end = tail !== '' ? tail : rest !== '' ? eol : ''
    return before + core + (core === '' ? '' : sep) + add + end + rest
  }
  const lead = /^(?:[ \t]*\r?\n)*/.exec(region)?.[0] ?? ''
  const body = region.slice(lead.length)
  if (body === '') return before + lead + add + (lead === '' && rest !== '' ? eol : '') + rest
  return before + lead + add + sep + body + rest
}

/** How much of the text the dialog shows (the link parser allows 4096 per parameter). */
const PREVIEW_CHARS = 1000

/** The text the user confirms: what will be written where. All wording comes from `t`. */
export function describeNewRequest(req: NewRequest, t: ReturnType<typeof useTranslation>['t']): string {
  const mode = req.mode === 'create' ? (req.overwrite ? 'newModeOverwrite' : 'newModeCreate') : req.mode === 'append' ? 'newModeAppend' : 'newModePrepend'
  const shown = req.content.length > PREVIEW_CHARS
    ? `${req.content.slice(0, PREVIEW_CHARS)}${t('deepLink.newMore', { rest: String(req.content.length - PREVIEW_CHARS) })}`
    : req.content
  return t('deepLink.newMessage', {
    size: req.clipboard ? t('deepLink.newSizeUnknown') : t('deepLink.newSize', { count: String(req.content.length) }),
    vault: req.vault ?? t('deepLink.newCurrentVault'),
    file: req.path,
    mode: t(`deepLink.${mode}`),
    heading: req.heading === null ? '' : t('deepLink.newHeading', { heading: req.heading }),
    content: req.clipboard ? t('deepLink.newClipboardSource') : shown === '' ? t('deepLink.newEmpty') : shown,
  })
}

/** Why a link did not write. */
export type NewFailure = 'vault-not-found' | 'read-only' | 'heading-missing' | 'conflict' | 'clipboard' | 'failed'

export type NewResult = { ok: true; vaultId: string; path: string; content: string } | { ok: false; failure: NewFailure }

export interface NewDeps {
  api: Pick<IApiClient, 'fetchFileContent' | 'saveFile'>
  vaults: ReadonlyArray<{ id: string; name: string; permission?: 'owner' | 'read' | 'write'; status?: string }>
  selectedVaultId: string | null
  readClipboard: () => Promise<string>
}

const MAX_NAME_TRIES = 99

export function errorCode(e: unknown): string | undefined {
  return typeof e === 'object' && e !== null ? (e as { code?: string }).code : undefined
}

export function mapError(e: unknown): NewFailure {
  switch (errorCode(e)) {
    case 'FORBIDDEN':
    case 'PERMISSION_DENIED': return 'read-only'
    case 'VAULT_NOT_FOUND': return 'vault-not-found'
    case 'CONFLICT':
    case 'FILE_CONFLICT': return 'conflict'
    default: return 'failed'
  }
}

/** The file's content, or `null` when it does not exist. Other errors are thrown. */
async function readIfExists(api: NewDeps['api'], vaultId: string, path: string) {
  try {
    return await api.fetchFileContent(vaultId, path)
  } catch (e) {
    if (errorCode(e) === 'FILE_NOT_FOUND') return null
    throw e
  }
}

/**
 * Carries out a confirmed link. Call it only after the user said yes.
 * A vault the user can only read is refused here; the server enforces write access again.
 * shortcut: create is check-then-write. `PUT /files` has no create-only mode (no `If-None-Match`),
 * so a note that appears between the check and the write is replaced; the server keeps the old
 * content as a version (`versions.maxPerFile > 0`). Upgrade when the file API gets an exclusive create.
 */
export async function runNewRequest(req: NewRequest, deps: NewDeps): Promise<NewResult> {
  const vaultId = req.vault === null ? deps.selectedVaultId : resolveVaultRef(req.vault, deps.vaults)
  const vault = deps.vaults.find((v) => v.id === vaultId)
  if (!vault || vault.status === 'error') return { ok: false, failure: 'vault-not-found' }
  if (vault.permission === 'read') return { ok: false, failure: 'read-only' }

  let content = req.content
  if (req.clipboard) {
    try { content = await deps.readClipboard() } catch { return { ok: false, failure: 'clipboard' } }
  }

  try {
    const existing = await readIfExists(deps.api, vault.id, req.path)
    if (req.mode === 'create') {
      let path = req.path
      if (existing !== null && !req.overwrite) {
        const base = req.path.replace(/\.md$/i, '')
        for (let n = 1; ; n++) {
          if (n > MAX_NAME_TRIES) return { ok: false, failure: 'failed' }
          path = `${base} ${n}.md`
          if ((await readIfExists(deps.api, vault.id, path)) === null) break
        }
      }
      await deps.api.saveFile(vault.id, path, content)
      return { ok: true, vaultId: vault.id, path, content }
    }
    if (existing === null) {
      await deps.api.saveFile(vault.id, req.path, content)
      return { ok: true, vaultId: vault.id, path: req.path, content }
    }
    if (existing.isBinary || existing.isTruncated) return { ok: false, failure: 'failed' }
    const next = insertIntoNote(existing.content, content, req.mode, req.heading, req.spacing)
    if (next === null) return { ok: false, failure: 'heading-missing' }
    await deps.api.saveFile(vault.id, req.path, next, existing.etag)
    return { ok: true, vaultId: vault.id, path: req.path, content: next }
  } catch (e) {
    return { ok: false, failure: mapError(e) }
  }
}
