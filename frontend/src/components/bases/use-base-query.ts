/**
 * useBaseQuery — the row fetch of a BasesView: runs the base's query while `active`, keeps only
 * the newest answer (a slow older one never overwrites a newer one), and re-queries, debounced,
 * when a note of the vault changes.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { BaseDocument, BaseRow, BaseView, FilterError } from '@slatebase/shared-contracts'
import type { IApiClient } from '../../api'
import { runBaseQuery } from '../../bases/query-engine'
import { onRealtimeVaultChange } from '../../state/realtimeVaultBridge'
import { extractErrorMessage } from '../../utils/error'
import { translateNow } from '../../i18n'

/** Quiet time after the last vault change before the view queries again. */
const VAULT_CHANGE_DEBOUNCE_MS = 250

export interface UseBaseQueryArgs {
  apiClient: IApiClient
  vaultId: string
  doc: BaseDocument | null
  view: BaseView | undefined
  hostPath: string | undefined
  /** Whether a built-in view shows (a plugin view and the source mode fetch nothing here). */
  active: boolean
}

export interface BaseQueryState {
  rows: BaseRow[]
  /** The row `this` stands for in filters and formulas (the host note); undefined when the base is opened on its own. */
  thisRow: BaseRow | undefined
  truncated: boolean
  /** Set by a plugin view that cut its own result. */
  setTruncated: (truncated: boolean) => void
  filterErrors: FilterError[]
  /** Every frontmatter key across the matched notes, offered as columns like Obsidian. */
  observedProperties: string[]
  /** Matches before the view's `limit` (Obsidian 1.15: "Showing 10 of 40"). */
  totalMatches: number
  queryError: string | null
  loading: boolean
  /** Runs the query again now (after an own write, which the backend's vault:change does not echo). */
  runQueryRef: MutableRefObject<() => Promise<void>>
}

/** See the file comment. */
export function useBaseQuery({ apiClient, vaultId, doc, view, hostPath, active }: UseBaseQueryArgs): BaseQueryState {
  const [rows, setRows] = useState<BaseRow[]>([])
  const [thisRow, setThisRow] = useState<BaseRow | undefined>(undefined)
  const [truncated, setTruncated] = useState(false)
  const [filterErrors, setFilterErrors] = useState<FilterError[]>([])
  const [observedProperties, setObservedProperties] = useState<string[]>([])
  const [totalMatches, setTotalMatches] = useState(0)
  const [queryError, setQueryError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Each query carries a number; only the newest one may write its result, so a slow older
  // answer (view switch, quick edits) never overwrites a newer one or ends its loading state.
  const querySeqRef = useRef(0)
  const runQuery = useCallback(async () => {
    if (!doc || !view) return
    const seq = ++querySeqRef.current
    setLoading(true)
    try {
      const { rows: resultRows, total: resultTotal, truncated: resultTruncated, propertyKeys, thisRow: resultThisRow, filterErrors: resultFilterErrors } = await runBaseQuery(apiClient, vaultId, doc, view, hostPath)
      if (seq !== querySeqRef.current) return
      setRows(resultRows)
      setThisRow(resultThisRow)
      setTotalMatches(resultTotal)
      setTruncated(resultTruncated)
      setFilterErrors(resultFilterErrors)
      setObservedProperties(propertyKeys)
      setQueryError(null)
    } catch (err) {
      if (seq !== querySeqRef.current) return
      setQueryError(extractErrorMessage(err, translateNow('basesUi.queryFailed')))
    } finally {
      if (seq === querySeqRef.current) setLoading(false)
    }
  }, [apiClient, vaultId, doc, view, hostPath])

  // Live refresh: re-query when any note in this vault changes (table only;
  // the plugin host's QueryController handles its own live refresh).
  const runQueryRef = useRef(runQuery)
  useEffect(() => { runQueryRef.current = runQuery }, [runQuery])
  // A new query (doc, view, host) or switching back to a built-in view fetches again. Through the
  // ref, which the effect above has just pointed at this render's `runQuery`.
  useEffect(() => { if (active) void runQueryRef.current() }, [runQuery, active])
  // Changes arrive in bursts (a sync, a multi-file move): one query per burst, not per file.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = onRealtimeVaultChange((event) => {
      if (event.vaultId !== vaultId || !active) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { timer = null; void runQueryRef.current() }, VAULT_CHANGE_DEBOUNCE_MS)
    })
    return () => { off(); if (timer) clearTimeout(timer) }
  }, [vaultId, active])

  return { rows, thisRow, truncated, setTruncated, filterErrors, observedProperties, totalMatches, queryError, loading, runQueryRef }
}
