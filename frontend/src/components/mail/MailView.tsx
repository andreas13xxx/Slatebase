/**
 * MailView — an Outlook-style mail client over the vault's mail-import accounts:
 * folder tree | message list | reading pane. Viewing is read-only (the server
 * opens mailboxes read-only, so nothing is marked read); a click imports mails
 * as notes through the same path as the poll import.
 *
 * Below 768 px the three columns become one pane at a time (folders -> list ->
 * reader) with a back button.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { FileInput, Search } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import type { MailDetailInfo, MailImportConfigInfo, MailSummaryInfo, MailboxTreeNode } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { ConfirmModal } from '../ConfirmModal'
import { showToast } from '../ToastNotification'
import { Button } from '../settings/ui'
import { MailFolderTree } from './MailFolderTree'
import { pickDefaultFolder } from './mailFolders'
import { MailMessageList } from './MailMessageList'
import { MailReader } from './MailReader'
import './MailView.css'

export interface MailViewProps {
  /** Opens a vault note (an imported mail) in a tab. */
  onOpenNote: (vaultId: string, path: string) => void
}

type Pane = 'folders' | 'list' | 'reader'

/** True for the abort a newer request causes on purpose. */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export function MailView({ onOpenNote }: MailViewProps) {
  const { t } = useTranslation()
  const { apiClient, state: appState } = useAppContext()
  const vaultId = appState.selectedVaultId

  const [accountsState, setAccountsState] = useState<{ vaultId: string; configs: MailImportConfigInfo[] } | null>(null)
  const [accountChoice, setAccountChoice] = useState<string | null>(null)
  const [treeTick, setTreeTick] = useState(0)
  const [treeState, setTreeState] = useState<{ key: string; nodes: MailboxTreeNode[] | null; error: string | null } | null>(null)
  const [folderChoice, setFolderChoice] = useState<{ accountId: string; path: string } | null>(null)

  const [listTick, setListTick] = useState(0)
  const [loadingMore, setLoadingMore] = useState(false)
  const [listState, setListState] = useState<{ key: string; messages: MailSummaryInfo[]; nextBefore: number | null; error: string | null } | null>(null)
  const [queryInput, setQueryInput] = useState('')
  const [query, setQuery] = useState('')

  const [selection, setSelection] = useState<{ key: string; uid: number } | null>(null)
  const [detailState, setDetailState] = useState<{ key: string; uid: number; detail: MailDetailInfo | null; error: string | null } | null>(null)
  const [checkedState, setCheckedState] = useState<{ key: string; uids: ReadonlySet<number> } | null>(null)

  const [markSeen, setMarkSeen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [confirmUids, setConfirmUids] = useState<{ uids: number[]; already: number } | null>(null)
  const [notePaths, setNotePaths] = useState<Record<number, string>>({})
  const [pane, setPane] = useState<Pane>('list')
  const [importedUids, setImportedUids] = useState<{ key: string; uids: ReadonlySet<number>; seen: ReadonlySet<number> } | null>(null)

  // Everything shown is derived from the current account/folder/search key, so a
  // switch drops the old data without any state being reset inside an effect.
  // Accounts belong to one vault: after a vault switch nothing of the old one is shown or requested.
  const accounts = accountsState?.vaultId === vaultId ? accountsState.configs : null
  const accountId = accountChoice && accounts?.some((a) => a.id === accountChoice) ? accountChoice : accounts?.[0]?.id ?? null
  const treeKey = vaultId && accountId ? `${vaultId}\n${accountId}\n${treeTick}` : null
  const tree = treeState?.key === treeKey ? treeState.nodes : null
  const treeError = treeState?.key === treeKey ? treeState.error : null
  const folder = folderChoice && folderChoice.accountId === accountId
    ? folderChoice.path
    : tree ? pickDefaultFolder(tree) : null
  const listKey = vaultId && accountId && folder ? `${vaultId}\n${accountId}\n${folder}\n${query}\n${listTick}` : null
  const currentList = listState?.key === listKey ? listState : null
  const listLoading = listKey !== null && (currentList === null || loadingMore) && !(currentList?.error)
  const rawMessages = currentList?.messages ?? []
  const imported = importedUids?.key === listKey ? importedUids : null
  const messages = imported
    ? rawMessages.map((m) => (imported.uids.has(m.uid) ? { ...m, imported: true, seen: m.seen || imported.seen.has(m.uid) } : m))
    : rawMessages
  const nextBefore = currentList?.nextBefore ?? null
  const listError = currentList?.error ?? null
  const selectedUid = selection?.key === listKey ? selection.uid : null
  const detailEntry = detailState?.key === listKey && detailState.uid === selectedUid ? detailState : null
  const detail = detailEntry?.detail ?? null
  const detailError = detailEntry?.error ?? null
  const checked: ReadonlySet<number> = checkedState?.key === listKey ? checkedState.uids : new Set<number>()

  const detailAbort = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!apiClient || !vaultId) return
    let cancelled = false
    void (async () => {
      try {
        const { configs } = await apiClient.listMailImportConfigs(vaultId)
        if (!cancelled) setAccountsState({ vaultId, configs })
      } catch {
        if (!cancelled) setAccountsState({ vaultId, configs: [] })
      }
    })()
    return () => { cancelled = true }
  }, [apiClient, vaultId])

  useEffect(() => {
    if (!apiClient || !vaultId || !accountId || !treeKey) return
    let cancelled = false
    void (async () => {
      try {
        const result = await apiClient.getMailImportMailboxTree(vaultId, accountId)
        if (!cancelled) setTreeState({ key: treeKey, nodes: result.tree, error: null })
      } catch (error) {
        if (!cancelled) setTreeState({ key: treeKey, nodes: null, error: extractErrorMessage(error, t('mailView.foldersError')) })
      }
    })()
    return () => { cancelled = true }
  }, [apiClient, vaultId, accountId, treeKey, t])

  // First page of the current folder/search. Aborted when the key changes.
  useEffect(() => {
    if (!apiClient || !vaultId || !accountId || !folder || !listKey) return
    const controller = new AbortController()
    void (async () => {
      try {
        const page = await apiClient.listMailMessages(vaultId, accountId, folder, { query: query || undefined, signal: controller.signal })
        if (!controller.signal.aborted) setListState({ key: listKey, messages: page.messages, nextBefore: page.nextBefore, error: null })
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return
        setListState({ key: listKey, messages: [], nextBefore: null, error: extractErrorMessage(error, t('mailView.listError')) })
      }
    })()
    return () => { controller.abort() }
  }, [apiClient, vaultId, accountId, folder, query, listKey, t])

  const loadMore = useCallback(async (): Promise<void> => {
    if (!apiClient || !vaultId || !accountId || !folder || !listKey || nextBefore === null) return
    setLoadingMore(true)
    try {
      const page = await apiClient.listMailMessages(vaultId, accountId, folder, { before: nextBefore, query: query || undefined })
      setListState((prev) => (prev?.key === listKey ? { key: listKey, messages: [...prev.messages, ...page.messages], nextBefore: page.nextBefore, error: null } : prev))
    } catch (error) {
      setListState((prev) => (prev?.key === listKey ? { ...prev, error: extractErrorMessage(error, t('mailView.listError')) } : prev))
    } finally {
      setLoadingMore(false)
    }
  }, [apiClient, vaultId, accountId, folder, listKey, nextBefore, query, t])

  const openMessage = useCallback(async (uid: number): Promise<void> => {
    if (!apiClient || !vaultId || !accountId || !folder || !listKey) return
    detailAbort.current?.abort()
    const controller = new AbortController()
    detailAbort.current = controller
    setSelection({ key: listKey, uid })
    setPane('reader')
    try {
      const result = await apiClient.getMailMessage(vaultId, accountId, folder, uid, controller.signal)
      if (!controller.signal.aborted) setDetailState({ key: listKey, uid, detail: result, error: null })
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return
      setDetailState({ key: listKey, uid, detail: null, error: extractErrorMessage(error, t('mailView.messageError')) })
    }
  }, [apiClient, vaultId, accountId, folder, listKey, t])

  const doImport = useCallback(async (uids: number[], force: boolean): Promise<void> => {
    if (!apiClient || !vaultId || !accountId || !folder || uids.length === 0) return
    setImporting(true)
    try {
      const { results } = await apiClient.importMailMessages(vaultId, accountId, folder, uids, { markSeen, force })
      const imported = results.filter((r) => r.status === 'imported')
      const duplicates = results.filter((r) => r.status === 'duplicate')
      const failed = results.filter((r) => r.status === 'error')
      if (imported.length > 0) showToast('success', t('mailView.importDone', { count: imported.length }))
      if (duplicates.length > 0) showToast('info', t('mailView.importDuplicates', { count: duplicates.length }))
      if (failed.length > 0) showToast('error', t('mailView.importFailed', { count: failed.length, error: failed[0]?.error ?? '' }))

      const done = new Set(results.filter((r) => r.status !== 'error').map((r) => r.uid))
      const nowSeen = markSeen ? new Set(imported.map((r) => r.uid)) : new Set<number>()
      if (listKey) {
        setImportedUids((prev) => {
          const base = prev?.key === listKey ? prev : { key: listKey, uids: new Set<number>(), seen: new Set<number>() }
          return { key: listKey, uids: new Set([...base.uids, ...done]), seen: new Set([...base.seen, ...nowSeen]) }
        })
        setCheckedState({ key: listKey, uids: new Set() })
      }
      setNotePaths((prev) => {
        const next = { ...prev }
        for (const r of imported) if (r.notePath) next[r.uid] = r.notePath
        return next
      })
    } catch (error) {
      showToast('error', extractErrorMessage(error, t('mailView.importRequestFailed')))
    } finally {
      setImporting(false)
    }
  }, [apiClient, vaultId, accountId, folder, listKey, markSeen, t])

  /** Imports straight away, or asks first when part of the selection was imported before. */
  const requestImport = useCallback((uids: number[]): void => {
    const already = messages.filter((m) => uids.includes(m.uid) && m.imported).length
    if (already > 0) setConfirmUids({ uids, already })
    else void doImport(uids, false)
  }, [messages, doImport])

  const handleDownload = useCallback(async (index: number): Promise<void> => {
    if (!apiClient || !vaultId || !accountId || !folder || selectedUid === null) return
    try {
      const blob = await apiClient.downloadMailAttachment(vaultId, accountId, folder, selectedUid, index)
      const name = detail?.attachments.find((a) => a.index === index)?.filename ?? 'attachment'
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      showToast('error', extractErrorMessage(error, t('mailView.downloadFailed')))
    }
  }, [apiClient, vaultId, accountId, folder, selectedUid, detail, t])

  const toggleChecked = useCallback((uid: number): void => {
    if (!listKey) return
    setCheckedState((prev) => {
      const next = new Set(prev?.key === listKey ? prev.uids : [])
      if (next.has(uid)) next.delete(uid)
      else next.add(uid)
      return { key: listKey, uids: next }
    })
  }, [listKey])

  const handleSearch = (event: FormEvent): void => {
    event.preventDefault()
    setQuery(queryInput.trim())
  }

  if (accounts === null) {
    return <div className="mail-view mail-view--message" role="status">{t('mailView.loading')}</div>
  }
  if (accounts.length === 0) {
    return (
      <div className="mail-view mail-view--message">
        <p>{t('mailView.noAccounts')}</p>
        <p className="mail-view__hint">{t('mailView.noAccountsHint')}</p>
      </div>
    )
  }

  return (
    <div className={`mail-view mail-view--pane-${pane}`}>
      <nav className="mail-pane mail-pane--folders" aria-label={t('mailView.foldersLabel')}>
        <label className="mail-account">
          <span className="mail-account__label">{t('mailView.account')}</span>
          <select value={accountId ?? ''} onChange={(e) => { setAccountChoice(e.target.value); setFolderChoice(null) }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {accountId && tree === null && !treeError && <p className="mail-pane__status" role="status">{t('mailView.loadingFolders')}</p>}
        {treeError && (
          <div className="mail-pane__status" role="alert">
            <p>{treeError}</p>
            <Button size="sm" onClick={() => setTreeTick((n) => n + 1)}>{t('mailView.retry')}</Button>
          </div>
        )}
        {tree && (
          <MailFolderTree key={accountId ?? ''} nodes={tree} selectedPath={folder} onSelect={(path) => { if (accountId) setFolderChoice({ accountId, path }); setPane('list') }} />
        )}
      </nav>

      <section className="mail-pane mail-pane--list" aria-label={t('mailView.listLabel')}>
        <div className="mail-list__toolbar">
          <button type="button" className="mail-list__back" onClick={() => setPane('folders')}>{t('mailView.back')}</button>
          <form className="mail-search" role="search" onSubmit={handleSearch}>
            <Search size={14} aria-hidden="true" />
            <input
              type="search"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={t('mailView.searchPlaceholder')}
              aria-label={t('mailView.searchLabel')}
            />
          </form>
          {checked.size > 0 && (
            <Button size="sm" variant="primary" disabled={importing} onClick={() => requestImport([...checked])}>
              <FileInput size={14} aria-hidden="true" /> {t('mailView.importSelected', { count: checked.size })}
            </Button>
          )}
        </div>
        {!folder && <p className="mail-pane__status">{t('mailView.pickFolder')}</p>}
        {listError && (
          <div className="mail-pane__status" role="alert">
            <p>{listError}</p>
            <Button size="sm" onClick={() => setListTick((n) => n + 1)}>{t('mailView.retry')}</Button>
          </div>
        )}
        {folder && !listError && !listLoading && messages.length === 0 && <p className="mail-pane__status">{t('mailView.noMessages')}</p>}
        <MailMessageList messages={messages} selectedUid={selectedUid} checked={checked} onOpen={(uid) => { void openMessage(uid) }} onToggleChecked={toggleChecked} />
        {listLoading && <p className="mail-pane__status" role="status">{t('mailView.loading')}</p>}
        {nextBefore !== null && !listLoading && (
          <Button size="sm" className="mail-list__more" onClick={() => { void loadMore() }}>{t('mailView.loadMore')}</Button>
        )}
      </section>

      <section className="mail-pane mail-pane--reader">
        {detailError && <p className="mail-pane__status" role="alert">{detailError}</p>}
        {selectedUid === null && <p className="mail-pane__status">{t('mailView.pickMessage')}</p>}
        {selectedUid !== null && !detail && !detailError && <p className="mail-pane__status" role="status">{t('mailView.loading')}</p>}
        {detail && selectedUid !== null && (
          <MailReader
            key={selectedUid}
            detail={detail}
            markSeen={markSeen}
            importing={importing}
            importedNotePath={notePaths[selectedUid] ?? null}
            onMarkSeenChange={setMarkSeen}
            onImport={() => requestImport([selectedUid])}
            onOpenNote={(path) => { if (vaultId) onOpenNote(vaultId, path) }}
            onDownload={(index) => { void handleDownload(index) }}
            onBack={() => setPane('list')}
          />
        )}
      </section>

      <ConfirmModal
        open={confirmUids !== null}
        title={t('mailView.reimportTitle')}
        message={t('mailView.reimportMessage', { count: confirmUids?.already ?? 0 })}
        confirmLabel={t('mailView.reimportConfirm')}
        variant="primary"
        onConfirm={() => {
          const uids = confirmUids?.uids ?? []
          setConfirmUids(null)
          void doImport(uids, true)
        }}
        onCancel={() => setConfirmUids(null)}
      />
    </div>
  )
}
