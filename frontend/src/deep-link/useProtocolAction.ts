import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react'
import type { IApiClient } from '../api'
import type { AppAction } from '../types'
import type { TabAction } from '../state/tabState'
import { generateTabId } from '../state/tabState'
import { openTab } from '../state/tabActions'
import { reloadVaultTree } from '../state'
import { createDailyNoteService, loadDailyNotesConfigFromServer } from '../state/dailyNoteService'
import { createUniqueNote } from '../state/uniqueNoteService'
import { add as addRecentFile } from '../state/recentFilesStore'
import { showToast } from '../components/ToastNotification'
import { useTranslation } from '../i18n'
import { protocolHandlerOwner, protocolPluginsSettled, runProtocolHandler } from '../plugins/compat/protocol-handlers'
import {
  consumeInvalidProtocolAction,
  consumePendingProtocolAction,
  storePendingProtocolAction,
  type ProtocolActionRequest,
} from './protocolAction'
import { resolveVaultRef } from './deepLink'
import { onFollowedProtocolAction } from './obsidianLinkBridge'
import { NEW_ACTION, parseNewRequest, runNewRequest, type NewRequest } from './uriNew'
import {
  CHOOSE_VAULT_ACTION,
  DAILY_ACTION,
  SEARCH_ACTION,
  UNIQUE_ACTION,
  parseDailyRequest,
  parseSearchRequest,
  parseUniqueRequest,
  runDailyRequest,
  runUniqueRequest,
  type DailyRequest,
  type NoteLinkResult,
  type UniqueRequest,
} from './uriActions'

/**
 * How long a link waits for a plugin to register its handler (plugins load after the vault opens).
 * A link nobody handled in that time is parked again, so a reload (or the next login) tries once
 * more until the stored link expires.
 */
export const PROTOCOL_ACTION_WAIT_MS = 120_000

const POLL_MS = 250

/** A link waiting for the user's yes: which plugin would run, and with what. */
export interface ProtocolActionPrompt {
  /** The plugin that would run; `null` for a built-in action (then `newRequest` is set). */
  pluginId: string | null
  request: ProtocolActionRequest
  /** The checked `obsidian://new` link, when the built-in handles it. */
  newRequest?: NewRequest
  /** The checked `obsidian://daily` link, when the built-in handles it. */
  dailyRequest?: DailyRequest
  /** The checked `obsidian://unique` link, when the built-in handles it. */
  uniqueRequest?: UniqueRequest
}

export interface UseProtocolActionOptions {
  vaults: ReadonlyArray<{ id: string; name: string; permission?: 'owner' | 'read' | 'write'; status?: string }>
  selectedVaultId: string | null
  apiClient: IApiClient
  tabDispatch: Dispatch<TabAction>
  /** Refreshes the explorer after a link created a note (the realtime echo skips the sender). */
  dispatch: Dispatch<AppAction>
  /** Shows the search panel with `query` for the vault (`obsidian://search`). Selecting the vault is its job. */
  openSearch: (vaultId: string, query: string) => void
  /** Shows the vault list (`obsidian://choose-vault`). */
  chooseVault: () => void
}

/** Actions Slatebase answers itself once no plugin has claimed them. */
const BUILT_IN_ACTIONS: ReadonlySet<string> = new Set([NEW_ACTION, DAILY_ACTION, UNIQUE_ACTION, SEARCH_ACTION, CHOOSE_VAULT_ACTION])

export interface UseProtocolAction {
  /** Set while the user has to confirm; render a confirmation for it. */
  prompt: ProtocolActionPrompt | null
  /** The user agreed: runs the plugin's handler. */
  confirm: () => void
  /** The user declined: drops the link. */
  cancel: () => void
}

/**
 * Picks up the `/obsidian?action=…` link the user arrived with, once the signed-in app is up, and
 * asks before any plugin code runs: a link can be sent by anyone, so opening one is not consent.
 * A link nobody handles within {@link PROTOCOL_ACTION_WAIT_MS} ends in a toast.
 */
export function useProtocolAction(options: UseProtocolActionOptions): UseProtocolAction {
  const { t } = useTranslation()
  const tRef = useRef(t)
  const optionsRef = useRef(options)
  useEffect(() => { tRef.current = t; optionsRef.current = options })
  const [request, setRequest] = useState<ProtocolActionRequest | null>(null)
  const [prompt, setPrompt] = useState<ProtocolActionPrompt | null>(null)

  // Consumed in an effect (not a state initializer) so StrictMode's second run finds nothing left.
  useEffect(() => {
    if (consumeInvalidProtocolAction()) showToast('error', tRef.current('deepLink.invalid'))
    const pending = consumePendingProtocolAction()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (pending) setRequest(pending)
  }, [])

  // A link clicked inside the app (note, canvas, context menu) arrives here instead of the address bar.
  useEffect(() => onFollowedProtocolAction(setRequest), [])

  // Wait for the handler: it appears once the plugin that owns it has loaded.
  useEffect(() => {
    if (!request) return
    const started = Date.now()
    const timer = setInterval(() => {
      const owner = protocolHandlerOwner(request.action)
      const expired = Date.now() - started > PROTOCOL_ACTION_WAIT_MS
      if (owner !== null) {
        clearInterval(timer)
        setPrompt({ pluginId: owner, request })
        setRequest(null)
      } else if (BUILT_IN_ACTIONS.has(request.action) && (protocolPluginsSettled() || expired)) {
        // A plugin that handles the action keeps it. The built-in takes over only once the plugins
        // are done loading (or the wait ran out), so a link without plugins does not hang.
        clearInterval(timer)
        setRequest(null)
        startBuiltIn(request, optionsRef, tRef, setPrompt)
      } else if (expired) {
        clearInterval(timer)
        showToast('error', tRef.current('deepLink.protocolNoHandler'))
        storePendingProtocolAction(request)
        setRequest(null)
      }
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [request])

  const confirm = useCallback(() => {
    const current = prompt
    setPrompt(null)
    if (!current) return
    if (current.newRequest) {
      void runBuiltInNew(current.newRequest, optionsRef.current, tRef)
      return
    }
    if (current.dailyRequest) {
      void runBuiltInDaily(current.dailyRequest, optionsRef.current, tRef)
      return
    }
    if (current.uniqueRequest) {
      void runBuiltInUnique(current.uniqueRequest, optionsRef.current, tRef)
      return
    }
    if (current.pluginId === null) return
    // Only the plugin the user was shown: if another one took over the action meanwhile, nothing runs.
    void runProtocolHandler(current.request.action, current.request.params, current.pluginId).then((ran) => {
      if (!ran) showToast('error', tRef.current('deepLink.protocolNoHandler'))
    })
  }, [prompt])

  const cancel = useCallback(() => setPrompt(null), [])

  return { prompt, confirm, cancel }
}

const FAILURE_KEY = {
  'vault-not-found': 'deepLink.notFound',
  'read-only': 'deepLink.newReadOnly',
  'heading-missing': 'deepLink.newHeadingMissing',
  conflict: 'deepLink.newConflict',
  clipboard: 'deepLink.newClipboard',
  failed: 'deepLink.newFailed',
} as const

type TRef = { current: ReturnType<typeof useTranslation>['t'] }

/** Parses a built-in link: write actions wait for the user's yes, the others run at once. */
function startBuiltIn(
  request: ProtocolActionRequest,
  optionsRef: { current: UseProtocolActionOptions },
  tRef: TRef,
  setPrompt: (prompt: ProtocolActionPrompt) => void,
): void {
  const invalid = () => showToast('error', tRef.current('deepLink.invalid'))
  switch (request.action) {
    case NEW_ACTION: {
      const newRequest = parseNewRequest(request.params)
      if (newRequest) setPrompt({ pluginId: null, request, newRequest })
      else invalid()
      return
    }
    case DAILY_ACTION: {
      const dailyRequest = parseDailyRequest(request.params)
      if (dailyRequest) setPrompt({ pluginId: null, request, dailyRequest })
      else invalid()
      return
    }
    case UNIQUE_ACTION: {
      const uniqueRequest = parseUniqueRequest(request.params)
      if (uniqueRequest) setPrompt({ pluginId: null, request, uniqueRequest })
      else invalid()
      return
    }
    case SEARCH_ACTION: {
      const search = parseSearchRequest(request.params)
      if (!search) { invalid(); return }
      const { vaults, selectedVaultId, openSearch } = optionsRef.current
      const vaultId = search.vault === null ? selectedVaultId : resolveVaultRef(search.vault, vaults)
      const vault = vaults.find((v) => v.id === vaultId)
      if (!vault || vault.status === 'error') showToast('error', tRef.current('deepLink.notFound'))
      else openSearch(vault.id, search.query)
      return
    }
    case CHOOSE_VAULT_ACTION:
      optionsRef.current.chooseVault()
      return
  }
}

/** Ends a confirmed note link: a toast (when something was written), the explorer refresh and (unless `silent`) the note in a tab. */
function finishNoteLink(
  result: NoteLinkResult,
  silent: boolean,
  { apiClient, tabDispatch, dispatch }: UseProtocolActionOptions,
  tRef: TRef,
  wrote = true,
): void {
  if (!result.ok) {
    showToast('error', tRef.current(FAILURE_KEY[result.failure]))
    return
  }
  const { vaultId, path, content } = result
  if (wrote) showToast('success', tRef.current('deepLink.newDone', { file: path }))
  void reloadVaultTree(dispatch, apiClient, vaultId)
  if (silent) return
  const fileName = path.split('/').pop() ?? path
  if (content === null) {
    // The link only opened the note: load it the usual way (it may be binary or too large to show whole).
    void openTab(tabDispatch, dispatch, apiClient, vaultId, path, fileName)
    return
  }
  tabDispatch({ type: 'OPEN_TAB', payload: { vaultId, filePath: path, fileName } })
  addRecentFile(vaultId, path)
  tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId: generateTabId(vaultId, path), content, isBinary: false } })
}

/** Writes the confirmed `new` link, then (unless `silent`) opens the note. Every outcome ends in a toast. */
async function runBuiltInNew(req: NewRequest, options: UseProtocolActionOptions, tRef: TRef): Promise<void> {
  const result = await runNewRequest(req, {
    api: options.apiClient,
    vaults: options.vaults,
    selectedVaultId: options.selectedVaultId,
    readClipboard: () => navigator.clipboard.readText(),
  })
  finishNoteLink(result, req.silent, options, tRef)
}

/** Opens (and, with `content`, extends) today's note for the confirmed `daily` link. */
async function runBuiltInDaily(req: DailyRequest, options: UseProtocolActionOptions, tRef: TRef): Promise<void> {
  const { apiClient } = options
  const dailyNotes = createDailyNoteService(apiClient)
  const result = await runDailyRequest(req, {
    api: apiClient,
    vaults: options.vaults,
    selectedVaultId: options.selectedVaultId,
    readClipboard: () => navigator.clipboard.readText(),
    openOrCreateDaily: async (vaultId) => dailyNotes.openOrCreate(vaultId, await loadDailyNotesConfigFromServer(apiClient, vaultId)),
  })
  // Only opening the note is not a save: no "Gespeichert" toast.
  finishNoteLink(result, req.silent, options, tRef, req.mode !== 'open')
}

/** Creates the note of the confirmed `unique` link. */
async function runBuiltInUnique(req: UniqueRequest, options: UseProtocolActionOptions, tRef: TRef): Promise<void> {
  const { apiClient } = options
  const result = await runUniqueRequest(req, {
    vaults: options.vaults,
    selectedVaultId: options.selectedVaultId,
    readClipboard: () => navigator.clipboard.readText(),
    createUnique: (vaultId, content) => createUniqueNote(apiClient, vaultId, content),
  })
  finishNoteLink(result, req.silent, options, tRef)
}
