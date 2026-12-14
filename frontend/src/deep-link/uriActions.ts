/**
 * The built-in `obsidian://daily`, `unique`, `search` and `choose-vault` actions, next to `new`
 * (`uriNew.ts`). They follow https://obsidian.md/help/Extending+Obsidian/Obsidian+URI.
 *
 * `daily` and `unique` write files, so like `new` they never run on their own: the caller shows the
 * request to the signed-in user first, and the write goes through the normal file API. `search`
 * and `choose-vault` only change what is on screen and run at once.
 *
 * Not mapped, same as for `new`: `path` (a file-system path), `paneType`, `x-success`/`x-error`
 * (a callback would be an open redirect) and merging YAML properties.
 *
 * @module deep-link/uriActions
 */

import type { IApiClient } from '../api'
import type { useTranslation } from '../i18n'
import { resolveVaultRef } from './deepLink'
import {
  flag,
  insertIntoNote,
  mapError,
  type NewDeps,
  type NewFailure,
  type NewSpacing,
} from './uriNew'

export const DAILY_ACTION = 'daily'
export const UNIQUE_ACTION = 'unique'
export const SEARCH_ACTION = 'search'
export const CHOOSE_VAULT_ACTION = 'choose-vault'

/** A validated `obsidian://daily` link. */
export interface DailyRequest {
  /** Vault id or name from the link; `null` = the vault that is open. */
  vault: string | null
  /** `open` only opens (and creates, when missing) today's note; the others add `content` to it. */
  mode: 'open' | 'append' | 'prepend'
  heading: string | null
  spacing: NewSpacing
  silent: boolean
  content: string
  /** Take the content from the clipboard instead of `content`. */
  clipboard: boolean
}

/** A validated `obsidian://unique` link. */
export interface UniqueRequest {
  vault: string | null
  silent: boolean
  content: string
  clipboard: boolean
}

/** A validated `obsidian://search` link. */
export interface SearchRequest {
  vault: string | null
  /** Empty = just show the search panel. */
  query: string
}

/**
 * Validates the parameters of an `obsidian://daily` link. It takes the parameters of `new` that make
 * sense for a note whose name Slatebase decides: `append`/`prepend`, `heading`, `spacing`, `content`,
 * `clipboard`, `silent`.
 *
 * @returns The request, or `null` for the unsupported `path`, both `append` and `prepend`, an empty
 *   `heading` or an unknown `spacing`.
 *   shortcut: `content` without `append`/`prepend` is appended. Obsidian would treat it like `new`
 *   and could replace the note with `overwrite`; a link never replaces the daily note here.
 */
export function parseDailyRequest(params: Record<string, string>): DailyRequest | null {
  if (params.path !== undefined) return null
  const append = flag(params, 'append')
  const prepend = flag(params, 'prepend')
  if (append && prepend) return null
  let heading: string | null = null
  if (params.heading !== undefined) {
    heading = params.heading.trim()
    if (heading === '' || /[\r\n]/.test(heading)) return null
  }
  const spacing = params.spacing?.trim().toLowerCase() ?? 'auto'
  if (spacing !== 'auto' && spacing !== 'newline' && spacing !== 'inline') return null
  const clipboard = flag(params, 'clipboard')
  const content = params.content ?? ''
  const adds = append || heading !== null || clipboard || content !== ''
  return {
    vault: params.vault ?? null,
    mode: prepend ? 'prepend' : adds ? 'append' : 'open',
    heading,
    spacing,
    silent: flag(params, 'silent'),
    content,
    clipboard,
  }
}

/** Validates the parameters of an `obsidian://unique` link; `null` for the unsupported `path`. */
export function parseUniqueRequest(params: Record<string, string>): UniqueRequest | null {
  if (params.path !== undefined) return null
  return {
    vault: params.vault ?? null,
    silent: flag(params, 'silent'),
    content: params.content ?? '',
    clipboard: flag(params, 'clipboard'),
  }
}

/** Validates the parameters of an `obsidian://search` link; `null` for a query with a line break. */
export function parseSearchRequest(params: Record<string, string>): SearchRequest | null {
  const query = params.query?.trim() ?? ''
  if (/[\r\n]/.test(query)) return null
  return { vault: params.vault ?? null, query }
}

/** How much of the text the dialog shows (the link parser allows 4096 per parameter). */
const PREVIEW_CHARS = 1000

type T = ReturnType<typeof useTranslation>['t']

function describeContent(content: string, clipboard: boolean, t: T): { size: string; content: string } {
  const shown = content.length > PREVIEW_CHARS
    ? `${content.slice(0, PREVIEW_CHARS)}${t('deepLink.newMore', { rest: String(content.length - PREVIEW_CHARS) })}`
    : content
  return {
    size: clipboard ? t('deepLink.newSizeUnknown') : t('deepLink.newSize', { count: String(content.length) }),
    content: clipboard ? t('deepLink.newClipboardSource') : shown === '' ? t('deepLink.newEmpty') : shown,
  }
}

/** The text the user confirms for a `daily` link: what will be written where. */
export function describeDailyRequest(req: DailyRequest, t: T): string {
  const mode = req.mode === 'open' ? 'dailyModeOpen' : req.mode === 'append' ? 'newModeAppend' : 'newModePrepend'
  return t('deepLink.dailyMessage', {
    vault: req.vault ?? t('deepLink.newCurrentVault'),
    mode: t(`deepLink.${mode}`),
    heading: req.heading === null ? '' : t('deepLink.newHeading', { heading: req.heading }),
    ...describeContent(req.content, req.clipboard, t),
  })
}

/** The text the user confirms for a `unique` link. */
export function describeUniqueRequest(req: UniqueRequest, t: T): string {
  return t('deepLink.uniqueMessage', {
    vault: req.vault ?? t('deepLink.newCurrentVault'),
    ...describeContent(req.content, req.clipboard, t),
  })
}

/**
 * What a confirmed `daily` or `unique` link did. `content` is the text now in the note, or `null`
 * when the link only opened it: the caller then loads the note itself (it may be binary or large).
 */
export type NoteLinkResult =
  | { ok: true; vaultId: string; path: string; content: string | null }
  | { ok: false; failure: NewFailure }

export interface DailyDeps extends Pick<NewDeps, 'vaults' | 'selectedVaultId' | 'readClipboard'> {
  api: Pick<IApiClient, 'fetchFileContent' | 'saveFile'>
  /** Opens today's note, creating it from the vault's daily-note template when it is missing. */
  openOrCreateDaily: (vaultId: string) => Promise<string>
}

/** Finds the vault of a link and refuses one that is gone, broken or read-only. */
function writableVault(
  ref: string | null,
  deps: Pick<NewDeps, 'vaults' | 'selectedVaultId'>,
): { ok: true; id: string } | { ok: false; failure: NewFailure } {
  const vaultId = ref === null ? deps.selectedVaultId : resolveVaultRef(ref, deps.vaults)
  const vault = deps.vaults.find((v) => v.id === vaultId)
  if (!vault || vault.status === 'error') return { ok: false, failure: 'vault-not-found' }
  if (vault.permission === 'read') return { ok: false, failure: 'read-only' }
  return { ok: true, id: vault.id }
}

async function clipboardText(deps: Pick<NewDeps, 'readClipboard'>): Promise<string | null> {
  try { return await deps.readClipboard() } catch { return null }
}

/** Carries out a confirmed `daily` link. Call it only after the user said yes. */
export async function runDailyRequest(req: DailyRequest, deps: DailyDeps): Promise<NoteLinkResult> {
  const vault = writableVault(req.vault, deps)
  if (!vault.ok) return vault
  let content = req.content
  if (req.clipboard) {
    const text = await clipboardText(deps)
    if (text === null) return { ok: false, failure: 'clipboard' }
    content = text
  }
  try {
    const path = await deps.openOrCreateDaily(vault.id)
    if (req.mode === 'open') return { ok: true, vaultId: vault.id, path, content: null }
    const existing = await deps.api.fetchFileContent(vault.id, path)
    if (existing.isBinary || existing.isTruncated) return { ok: false, failure: 'failed' }
    const next = insertIntoNote(existing.content, content, req.mode, req.heading, req.spacing)
    if (next === null) return { ok: false, failure: 'heading-missing' }
    await deps.api.saveFile(vault.id, path, next, existing.etag)
    return { ok: true, vaultId: vault.id, path, content: next }
  } catch (e) {
    return { ok: false, failure: mapError(e) }
  }
}

export interface UniqueDeps extends Pick<NewDeps, 'vaults' | 'selectedVaultId' | 'readClipboard'> {
  /** Creates the note (named by the current time, in the vault's unique-note folder) and returns its path. */
  createUnique: (vaultId: string, content: string) => Promise<string>
}

/** Carries out a confirmed `unique` link. Call it only after the user said yes. */
export async function runUniqueRequest(req: UniqueRequest, deps: UniqueDeps): Promise<NoteLinkResult> {
  const vault = writableVault(req.vault, deps)
  if (!vault.ok) return vault
  let content = req.content
  if (req.clipboard) {
    const text = await clipboardText(deps)
    if (text === null) return { ok: false, failure: 'clipboard' }
    content = text
  }
  try {
    const path = await deps.createUnique(vault.id, content)
    return { ok: true, vaultId: vault.id, path, content }
  } catch (e) {
    return { ok: false, failure: mapError(e) }
  }
}
