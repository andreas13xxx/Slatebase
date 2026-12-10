import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react'
import type { IApiClient } from '../api'
import type { TabAction } from '../state/tabState'
import { generateTabId } from '../state/tabState'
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
import { NEW_ACTION, parseNewRequest, runNewRequest, type NewRequest } from './uriNew'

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
}

export interface UseProtocolActionOptions {
  vaults: ReadonlyArray<{ id: string; name: string; permission?: 'owner' | 'read' | 'write'; status?: string }>
  selectedVaultId: string | null
  apiClient: IApiClient
  tabDispatch: Dispatch<TabAction>
}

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
      } else if (request.action === NEW_ACTION && (protocolPluginsSettled() || expired)) {
        // A plugin that handles `new` keeps it. The built-in takes over only once the plugins are
        // done loading (or the wait ran out), so a link without plugins does not hang.
        clearInterval(timer)
        const newRequest = parseNewRequest(request.params)
        if (newRequest) setPrompt({ pluginId: null, request, newRequest })
        else showToast('error', tRef.current('deepLink.invalid'))
        setRequest(null)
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

/** Writes the confirmed link, then (unless `silent`) opens the note. Every outcome ends in a toast. */
async function runBuiltInNew(
  req: NewRequest,
  { vaults, selectedVaultId, apiClient, tabDispatch }: UseProtocolActionOptions,
  tRef: { current: ReturnType<typeof useTranslation>['t'] },
): Promise<void> {
  const result = await runNewRequest(req, {
    api: apiClient,
    vaults,
    selectedVaultId,
    readClipboard: () => navigator.clipboard.readText(),
  })
  if (!result.ok) {
    showToast('error', tRef.current(FAILURE_KEY[result.failure]))
    return
  }
  showToast('success', tRef.current('deepLink.newDone', { file: result.path }))
  if (req.silent) return
  const { vaultId, path, content } = result
  tabDispatch({ type: 'OPEN_TAB', payload: { vaultId, filePath: path, fileName: path.split('/').pop() ?? path } })
  addRecentFile(vaultId, path)
  tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId: generateTabId(vaultId, path), content, isBinary: false } })
}
