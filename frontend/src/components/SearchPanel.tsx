import React, { useState, useRef, useCallback, useEffect, useMemo, type ReactNode } from 'react'
import { Search, ChevronDown, ChevronRight, Loader2, Replace, FileText, HelpCircle, FolderOpen, Pencil, Trash2, ChevronsDownUp, AlignLeft, Lightbulb, Copy, ArrowUpDown } from 'lucide-react'
import { useSearchContext } from '../state/searchContext'
import { useAppContext } from '../state'
import { useTranslation, type TranslationKey } from '../i18n'
import { performSearch, performMultiVaultSearch, performReplace, performSingleReplace } from '../state/searchActions'
import { ConfirmModal } from './ConfirmModal'
import { hoverPreviewProps } from './hoverPreviewTrigger'
import { highlightSearchQuery } from './search-operator-highlight'
import { SearchOperatorHelp } from './SearchOperatorHelp'
import { SearchExplanation } from './SearchExplanation'
import { showToast } from './ToastNotification'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { buildTFileFromPath } from '../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { revealInExplorer, renameInExplorer, deleteInExplorer } from '../state/fileNavigation'
import { sortSearchResults, resultsAsMarkdown, type SearchFileResult, type SearchHit, type SearchSortOrder, type SearchViewOption, type SearchQueryNode } from '../state/searchState'
import type { VaultInfo } from '../types'
import type { ISearchApiClient } from '../state/searchActions'
import { useLongPress } from '../hooks/useLongPress'
import './SearchPanel.css'
import { warnFailure } from '../utils/reportFailure'

/**
 * Props for the SearchPanel component.
 */
export interface SearchPanelProps {
  vaults: VaultInfo[]
  selectedVaultId: string | null
  hasWriteAccess: boolean
  onNavigateToResult: (vaultId: string, filePath: string, line: number) => void
}

/**
 * SearchPanel — main search and replace component.
 * Displays search input, replace section, toggle options, vault scope selector,
 * and results area with loading/empty states.
 * Implements 300ms debounce on input and AbortController for request cancellation.
 */
export function SearchPanel({
  vaults,
  selectedVaultId,
  hasWriteAccess,
  onNavigateToResult,
}: SearchPanelProps) {
  const { state, dispatch } = useSearchContext()
  const { apiClient } = useAppContext()
  const { t } = useTranslation()
  const [replaceExpanded, setReplaceExpanded] = useState(false)
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false)
  const [showOperatorHelp, setShowOperatorHelp] = useState(false)

  // Autocomplete state
  const [acSuggestions, setAcSuggestions] = useState<string[]>([])
  const [acVisible, setAcVisible] = useState(false)
  const [acSelectedIndex, setAcSelectedIndex] = useState(0)
  const [acTags, setAcTags] = useState<string[]>([])
  const [acPropertyKeys, setAcPropertyKeys] = useState<string[]>([])
  const inputRef = useRef<HTMLInputElement>(null)

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortControllerRef = useRef<AbortController | null>(null)
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Load autocomplete data sources when vault changes
  useEffect(() => {
    if (!selectedVaultId || !apiClient) return
    let cancelled = false
    apiClient.getGraphMeta(selectedVaultId).then((meta) => {
      if (cancelled) return
      setAcTags(meta.tags.map((t) => t.name))
      setAcPropertyKeys(meta.propertyKeys.map((p) => p.key))
    }).catch((err: unknown) => warnFailure('search', err, 'no autocomplete for tags and properties'))
    return () => { cancelled = true }
  }, [selectedVaultId, apiClient])

  /**
   * Detects the active operator prefix at the cursor position.
   * Returns the operator type and the partial value typed so far, or null.
   */
  const detectActiveOperator = useCallback((query: string, cursorPos: number): { type: string; partial: string; insertStart: number } | null => {
    // Look backwards from cursor for an operator pattern
    const beforeCursor = query.slice(0, cursorPos)
    const match = beforeCursor.match(/(?:^|\s)-?(path|file|tag|property):([^\s]*)$/)
    if (!match) return null
    const type = match[1]!
    const partial = match[2]!
    // file: has no autocomplete (too many candidates)
    if (type === 'file') return null
    const insertStart = cursorPos - partial.length
    return { type, partial, insertStart }
  }, [])

  /**
   * Updates autocomplete suggestions based on current cursor position.
   */
  const updateAutocomplete = useCallback(() => {
    const input = inputRef.current
    if (!input) { setAcVisible(false); return }

    const cursorPos = input.selectionStart ?? state.query.length
    const active = detectActiveOperator(state.query, cursorPos)

    if (!active) {
      setAcVisible(false)
      return
    }

    let source: string[]
    if (active.type === 'tag') {
      source = acTags
    } else if (active.type === 'property') {
      source = acPropertyKeys
    } else if (active.type === 'path') {
      // Top-level directory names from the loaded tree
      const tree = vaults.find((v) => v.id === selectedVaultId)
      source = tree ? [] : [] // Path autocomplete from tree not easily available here — skip for now
    } else {
      source = []
    }

    const filtered = active.partial
      ? source.filter((s) => s.toLowerCase().startsWith(active.partial.toLowerCase())).slice(0, 10)
      : source.slice(0, 10)

    if (filtered.length === 0) {
      setAcVisible(false)
      return
    }

    setAcSuggestions(filtered)
    setAcSelectedIndex(0)
    setAcVisible(true)
  }, [state.query, acTags, acPropertyKeys, detectActiveOperator, vaults, selectedVaultId])

  /**
   * Inserts the selected autocomplete suggestion into the query.
   */
  const acceptSuggestion = useCallback((suggestion: string) => {
    const input = inputRef.current
    if (!input) return

    const cursorPos = input.selectionStart ?? state.query.length
    const active = detectActiveOperator(state.query, cursorPos)
    if (!active) return

    const before = state.query.slice(0, active.insertStart)
    const after = state.query.slice(cursorPos)
    // Quote the value if it contains spaces
    const value = suggestion.includes(' ') ? `"${suggestion}"` : suggestion
    const newQuery = before + value + (after.startsWith(' ') ? after : ' ' + after)

    dispatch({ type: 'SET_QUERY', payload: newQuery.trimEnd() })
    setAcVisible(false)
  }, [state.query, detectActiveOperator, dispatch])

  /**
   * Handles keyboard events in the search input for autocomplete navigation.
   */
  const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!acVisible) return

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setAcSelectedIndex((prev) => (prev + 1) % acSuggestions.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setAcSelectedIndex((prev) => (prev - 1 + acSuggestions.length) % acSuggestions.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const selected = acSuggestions[acSelectedIndex]
      if (selected) acceptSuggestion(selected)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      setAcVisible(false)
    }
  }, [acVisible, acSuggestions, acSelectedIndex, acceptSuggestion])

  /**
   * Triggers a search after debounce. Uses AbortController to cancel
   * any in-flight request before starting a new one.
   */
  const triggerSearch = useCallback((query: string) => {
    // Abort any in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
    }

    if (!query.trim()) {
      dispatch({ type: 'CLEAR_RESULTS' })
      return
    }

    const controller = new AbortController()
    abortControllerRef.current = controller

    // Use the authenticated ApiClient from AppContext as ISearchApiClient adapter
    const searchApiClient: ISearchApiClient = {
      searchVault: (vaultId: string, params: Record<string, string>, signal?: AbortSignal) =>
        apiClient!.searchVault(vaultId, params, signal),
      searchMultiVault: (params: Record<string, string>, signal?: AbortSignal) =>
        apiClient!.searchMultiVault(params, signal),
      replaceInVault: (vaultId: string, body) =>
        apiClient!.replaceInVault(vaultId, body as object),
    }

    const searchOptions = {
      query,
      caseSensitive: state.caseSensitive,
      regex: state.regex,
    }

    if (state.scope === 'all') {
      performMultiVaultSearch(dispatch, searchApiClient, searchOptions, controller.signal)
    } else if (selectedVaultId) {
      performSearch(dispatch, searchApiClient, selectedVaultId, searchOptions, controller.signal)
    }
  }, [dispatch, state.caseSensitive, state.regex, state.scope, selectedVaultId, apiClient])

  /**
   * Builds an API client adapter for replace operations using the authenticated ApiClient.
   */
  const buildReplaceApiClient = useCallback((): ISearchApiClient => {
    return {
      searchVault: (vaultId: string, params: Record<string, string>, signal?: AbortSignal) =>
        apiClient!.searchVault(vaultId, params, signal),
      searchMultiVault: (params: Record<string, string>, signal?: AbortSignal) =>
        apiClient!.searchMultiVault(params, signal),
      replaceInVault: (vaultId: string, body) =>
        apiClient!.replaceInVault(vaultId, body as object),
    }
  }, [apiClient])

  /**
   * Handles a single-hit replace operation for a specific file.
   */
  const handleSingleReplace = useCallback(async (filePath: string) => {
    if (!selectedVaultId || !state.query.trim()) return

    const apiClient = buildReplaceApiClient()

    await performSingleReplace(dispatch, apiClient, selectedVaultId, {
      query: state.query,
      replacement: state.replacement,
      caseSensitive: state.caseSensitive,
      regex: state.regex,
      filePath,
    })

    // Re-trigger search to refresh results
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      triggerSearch(state.query)
    }, 100)
  }, [selectedVaultId, state.query, state.replacement, state.caseSensitive, state.regex, dispatch, buildReplaceApiClient, triggerSearch])

  /**
   * Handles confirming the "Replace All" operation.
   */
  const handleReplaceAllConfirm = useCallback(async () => {
    if (!selectedVaultId || !state.query.trim()) return

    setShowReplaceConfirm(false)
    const apiClient = buildReplaceApiClient()

    // Replace exactly in the files the search shows for this vault, not in every file that
    // happens to contain the text (the query may narrow by path, tag, OR, …). The server caps at 100.
    const vaultFiles = state.scope === 'all' ? state.vaultResults?.[selectedVaultId] ?? [] : state.results ?? []
    const paths = vaultFiles.map((f) => f.filePath).slice(0, 100)
    if (paths.length === 0) return

    await performReplace(dispatch, apiClient, selectedVaultId, {
      query: state.query,
      replacement: state.replacement,
      caseSensitive: state.caseSensitive,
      regex: state.regex,
      paths,
    })

    // Re-trigger search to refresh results after replace
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current)
    refreshTimerRef.current = setTimeout(() => {
      refreshTimerRef.current = null
      triggerSearch(state.query)
    }, 100)
  }, [selectedVaultId, state.query, state.replacement, state.caseSensitive, state.regex, state.scope, state.results, state.vaultResults, dispatch, buildReplaceApiClient, triggerSearch])

  /**
   * Derives replace feedback directly from state — no useEffect needed.
   */
  const replaceFeedback: { type: 'success' | 'error'; message: string } | null =
    state.replaceError
      ? { type: 'error', message: state.replaceError }
      : state.lastReplaceResult
        ? {
            type: 'success',
            message: state.lastReplaceResult.totalReplacements > 0
              ? t('search.replaceSuccess', {
                  count: state.lastReplaceResult.totalReplacements,
                  fileCount: state.lastReplaceResult.fileCount,
                })
              : t('search.replaceNoHits'),
          }
        : null

  /**
   * Computes the replace preview counts for the confirmation dialog.
   */
  const replacePreviewCounts = state.results
    ? { fileCount: state.results.length, hitCount: state.totalHits }
    : { fileCount: 0, hitCount: 0 }

  /** Highlighted segments for the operator shadow-layer overlay. */
  const highlightSegments = useMemo(() => highlightSearchQuery(state.query), [state.query])

  /**
   * Handles search input changes with 300ms debounce.
   */
  const handleQueryChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const newQuery = e.target.value
    dispatch({ type: 'SET_QUERY', payload: newQuery })

    // Clear previous debounce timer
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }

    // If input is empty, clear results immediately
    if (!newQuery.trim()) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
        abortControllerRef.current = null
      }
      dispatch({ type: 'CLEAR_RESULTS' })
      return
    }

    // Set new 300ms debounce timer
    debounceTimerRef.current = setTimeout(() => {
      triggerSearch(newQuery)
    }, 300)
  }, [dispatch, triggerSearch])

  /**
   * Handles replacement input changes.
   */
  const handleReplacementChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    dispatch({ type: 'SET_REPLACEMENT', payload: e.target.value })
  }, [dispatch])

  /**
   * Toggles case-sensitive option and re-triggers search.
   */
  const handleToggleCaseSensitive = useCallback(() => {
    const newValue = !state.caseSensitive
    dispatch({ type: 'SET_OPTION', payload: { key: 'caseSensitive', value: newValue } })
    if (state.query.trim()) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        triggerSearch(state.query)
      }, 300)
    }
  }, [dispatch, state.caseSensitive, state.query, triggerSearch])

  /**
   * Toggles regex option and re-triggers search.
   */
  const handleToggleRegex = useCallback(() => {
    const newValue = !state.regex
    dispatch({ type: 'SET_OPTION', payload: { key: 'regex', value: newValue } })
    if (state.query.trim()) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        triggerSearch(state.query)
      }, 300)
    }
  }, [dispatch, state.regex, state.query, triggerSearch])

  /**
   * Handles vault scope change and re-triggers search.
   */
  const handleScopeChange = useCallback((e: React.ChangeEvent<HTMLSelectElement>) => {
    const newScope = e.target.value as 'single' | 'all'
    dispatch({ type: 'SET_OPTION', payload: { key: 'scope', value: newScope } })
    if (state.query.trim()) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      debounceTimerRef.current = setTimeout(() => {
        triggerSearch(state.query)
      }, 300)
    }
  }, [dispatch, state.query, triggerSearch])

  /**
   * Toggles replace section visibility.
   */
  const handleToggleReplace = useCallback(() => {
    setReplaceExpanded(prev => !prev)
  }, [])

  // Cleanup timers and abort controllers on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current)
      }
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current)
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort()
      }
    }
  }, [])

  const hasResults = state.results !== null && state.results.length > 0
  const showNoResults = !state.loading && state.results !== null && state.results.length === 0 && state.query.trim().length > 0
  const showError = !state.loading && state.error !== null
  const showReplaceActions = replaceExpanded && hasWriteAccess && hasResults && !state.loading

  /**
   * Handles clicking on a search hit to navigate to the file at the specific line.
   */
  const handleHitClick = useCallback((vaultId: string, filePath: string, line: number) => {
    const resultId = `${vaultId}::${filePath}:${line}`
    dispatch({ type: 'SET_ACTIVE_RESULT', payload: resultId })
    onNavigateToResult(vaultId, filePath, line)
  }, [dispatch, onNavigateToResult])

  /**
   * Generates the unique result ID for a given hit.
   */
  const getResultId = useCallback((vaultId: string, filePath: string, line: number): string => {
    return `${vaultId}::${filePath}:${line}`
  }, [])

  const sortedResults = useMemo(
    () => (state.results ? sortSearchResults(state.results, state.sortOrder, state.parsedQuery) : []),
    [state.results, state.sortOrder, state.parsedQuery],
  )
  const display = useMemo(
    () => ({ collapsed: state.collapsed, showContext: state.showContext }),
    [state.collapsed, state.showContext],
  )

  /** Copies the result files as a Markdown list of links (Obsidian's "Copy search results"). */
  const handleCopyResults = useCallback(() => {
    const files = state.scope === 'all' && state.vaultResults
      ? Object.values(state.vaultResults).flatMap((r) => sortSearchResults(r, state.sortOrder, state.parsedQuery))
      : sortedResults
    if (files.length === 0) return
    navigator.clipboard.writeText(resultsAsMarkdown(files)).then(
      () => showToast('success', t('search.copied', { count: files.length })),
      () => showToast('error', t('search.copyFailed')),
    )
  }, [state.scope, state.vaultResults, state.sortOrder, state.parsedQuery, sortedResults, t])

  return (
    <div className="search-panel">
      <div className="search-panel__header">
        <div className="search-panel__input-row">
          <div className="search-panel__input-wrapper">
            <Search size={14} className="search-panel__input-icon" />
            <div className="search-panel__highlight-layer" aria-hidden="true">
              {highlightSegments.map((seg, i) => (
                <span key={i} className={`search-panel__highlight--${seg.type}`}>{seg.text}</span>
              ))}
            </div>
            <input
              ref={inputRef}
              type="text"
              className="search-panel__input"
              placeholder={t('search.placeholder')}
              value={state.query}
              onChange={handleQueryChange}
              onKeyDown={handleInputKeyDown}
              onInput={updateAutocomplete}
              onClick={updateAutocomplete}
              aria-label={t('search.inputAriaLabel')}
              role="combobox"
              aria-expanded={acVisible}
              aria-controls="search-operator-autocomplete"
              aria-autocomplete="list"
            />
            {acVisible && acSuggestions.length > 0 && (
              <ul className="search-panel__autocomplete" role="listbox" id="search-operator-autocomplete">
                {acSuggestions.map((suggestion, i) => (
                  <li
                    key={suggestion}
                    className={`search-panel__autocomplete-item ${i === acSelectedIndex ? 'search-panel__autocomplete-item--active' : ''}`}
                    role="option"
                    aria-selected={i === acSelectedIndex}
                    onMouseDown={(e) => { e.preventDefault(); acceptSuggestion(suggestion) }}
                  >
                    {suggestion}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <button
            className={`search-panel__toggle ${state.caseSensitive ? 'search-panel__toggle--active' : ''}`}
            title={t('search.caseSensitive')}
            onClick={handleToggleCaseSensitive}
            aria-pressed={state.caseSensitive}
            aria-label={t('search.caseSensitive')}
          >
            Aa
          </button>
          <button
            className={`search-panel__toggle ${state.regex ? 'search-panel__toggle--active' : ''}`}
            title={t('search.regex')}
            onClick={handleToggleRegex}
            aria-pressed={state.regex}
            aria-label={t('search.regex')}
          >
            .*
          </button>
          <button
            className="search-panel__toggle"
            title={t('search.operatorHelpButton')}
            onClick={() => setShowOperatorHelp((v) => !v)}
            aria-label={t('search.operatorHelpButton')}
          >
            <HelpCircle size={14} />
          </button>
        </div>

        <div className="search-panel__replace-section">
          <button
            className="search-panel__replace-toggle"
            onClick={handleToggleReplace}
            title={replaceExpanded ? t('search.collapseReplace') : t('search.expandReplace')}
            aria-expanded={replaceExpanded}
            aria-label={t('search.replaceSectionAriaLabel')}
          >
            {replaceExpanded
              ? <ChevronDown size={14} />
              : <ChevronRight size={14} />
            }
            <span className="search-panel__replace-label">{t('search.replace')}</span>
          </button>
          {replaceExpanded && hasWriteAccess && (
            <div className="search-panel__replace-input-row">
              <input
                type="text"
                className="search-panel__replace-input"
                placeholder={t('search.replacePlaceholder')}
                value={state.replacement}
                onChange={handleReplacementChange}
                aria-label={t('search.replace')}
              />
              {showReplaceActions && (
                <button
                  className="search-panel__replace-all-btn"
                  onClick={() => setShowReplaceConfirm(true)}
                  disabled={state.replaceLoading}
                  title={t('search.replaceAllTitle')}
                  aria-label={t('search.replaceAll')}
                >
                  <Replace size={12} />
                  <span>{t('search.replaceAll')}</span>
                </button>
              )}
            </div>
          )}
          {replaceExpanded && hasWriteAccess && replaceFeedback && (
            <div className={`search-panel__replace-feedback search-panel__replace-feedback--${replaceFeedback.type}`}>
              {replaceFeedback.message}
            </div>
          )}
          {replaceExpanded && hasWriteAccess && state.replaceLoading && (
            <div className="search-panel__replace-feedback search-panel__replace-feedback--loading">
              <Loader2 size={12} className="search-panel__spinner" />
              <span>{t('search.replacing')}</span>
            </div>
          )}
        </div>

        <div className="search-panel__scope">
          <select
            className="search-panel__scope-select"
            value={state.scope}
            onChange={handleScopeChange}
            aria-label={t('search.scopeAriaLabel')}
          >
            <option value="single">{t('search.scopeCurrentVault')}</option>
            <option value="all">{t('search.scopeAllVaults')}</option>
          </select>
        </div>

        <div className="search-panel__toolbar" role="toolbar" aria-label={t('search.toolbarAriaLabel')}>
          <label className="search-panel__sort">
            <ArrowUpDown size={13} aria-hidden="true" />
            <select
              className="search-panel__sort-select"
              value={state.sortOrder}
              onChange={(e) => dispatch({ type: 'SET_SORT_ORDER', payload: e.target.value as SearchSortOrder })}
              aria-label={t('search.sortLabel')}
            >
              {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{t(o.labelKey)}</option>)}
            </select>
          </label>
          {VIEW_TOGGLES.map(({ option, labelKey, Icon }) => (
            <button
              key={option}
              type="button"
              className={`search-panel__toggle ${state[option] ? 'search-panel__toggle--active' : ''}`}
              title={t(labelKey)}
              aria-label={t(labelKey)}
              aria-pressed={state[option]}
              onClick={() => dispatch({ type: 'TOGGLE_VIEW_OPTION', payload: option })}
            >
              <Icon size={14} />
            </button>
          ))}
          <button
            type="button"
            className="search-panel__toggle"
            title={t('search.copyResults')}
            aria-label={t('search.copyResults')}
            disabled={!hasResults}
            onClick={handleCopyResults}
          >
            <Copy size={14} />
          </button>
        </div>
      </div>

      <div className="search-panel__results">
        {state.loading && (
          <div className="search-panel__loading">
            <Loader2 size={20} className="search-panel__spinner" />
            <span className="search-panel__loading-text">{t('search.searching')}</span>
          </div>
        )}

        {showNoResults && (
          <div className="search-panel__empty">
            {t('search.noResults')}
          </div>
        )}

        {showError && (
          <div className="search-panel__error">
            {state.error}
          </div>
        )}

        {state.explain && state.parsedQuery && !state.loading && (
          <SearchExplanation query={state.parsedQuery} />
        )}

        {hasResults && !state.loading && (
          <div className="search-panel__results-list">
            <div className="search-panel__results-summary">
              {state.totalHits > 0
                ? t('search.hitsCount', { count: state.totalHits })
                : t('search.filesCount', { count: state.results!.length })}
              {state.truncated && state.truncationMessage && (
                <span className="search-panel__truncation-hint">
                  {' '}— {state.truncationMessage}
                </span>
              )}
            </div>

            {state.scope === 'all' && state.vaultResults ? (
              <SearchResultsMultiVault
                vaultResults={state.vaultResults}
                sortOrder={state.sortOrder}
                parsedQuery={state.parsedQuery}
                display={display}
                vaults={vaults}
                activeResultId={state.activeResultId}
                query={state.query}
                onHitClick={handleHitClick}
                getResultId={getResultId}
                onReplace={replaceExpanded && hasWriteAccess ? handleSingleReplace : undefined}
                replaceLoading={state.replaceLoading}
                selectedVaultId={selectedVaultId}
              />
            ) : (
              <SearchResultsFileGroups
                results={sortedResults}
                display={display}
                vaultId={selectedVaultId ?? ''}
                activeResultId={state.activeResultId}
                query={state.query}
                onHitClick={handleHitClick}
                getResultId={getResultId}
                onReplace={replaceExpanded && hasWriteAccess ? handleSingleReplace : undefined}
                replaceLoading={state.replaceLoading}
              />
            )}
          </div>
        )}
      </div>

      <ConfirmModal
        open={showReplaceConfirm}
        title={t('search.confirmReplaceAllTitle')}
        message={t('search.confirmReplaceAllMessage', {
          hitCount: replacePreviewCounts.hitCount,
          fileCount: replacePreviewCounts.fileCount,
        })}
        confirmLabel={t('search.replace')}
        cancelLabel={t('common.cancel')}
        variant="primary"
        onConfirm={handleReplaceAllConfirm}
        onCancel={() => setShowReplaceConfirm(false)}
      />

      <SearchOperatorHelp
        open={showOperatorHelp}
        onClose={() => setShowOperatorHelp(false)}
      />
    </div>
  )
}


// ─── Helper Components for Results Display ───────────────────────────────────

/** How the file groups are shown (results-area toggles). */
interface ResultDisplay {
  collapsed: boolean
  showContext: boolean
}

const SORT_OPTIONS: Array<{ value: SearchSortOrder; labelKey: TranslationKey }> = [
  { value: 'relevance', labelKey: 'search.sort.relevance' },
  { value: 'name-asc', labelKey: 'search.sort.nameAsc' },
  { value: 'name-desc', labelKey: 'search.sort.nameDesc' },
  { value: 'mtime-desc', labelKey: 'search.sort.mtimeDesc' },
  { value: 'mtime-asc', labelKey: 'search.sort.mtimeAsc' },
  { value: 'ctime-desc', labelKey: 'search.sort.ctimeDesc' },
  { value: 'ctime-asc', labelKey: 'search.sort.ctimeAsc' },
]

const VIEW_TOGGLES: Array<{ option: SearchViewOption; labelKey: TranslationKey; Icon: typeof Copy }> = [
  { option: 'collapsed', labelKey: 'search.collapseResults', Icon: ChevronsDownUp },
  { option: 'showContext', labelKey: 'search.showContext', Icon: AlignLeft },
  { option: 'explain', labelKey: 'search.explainTerms', Icon: Lightbulb },
]

interface SearchResultsFileGroupsProps {
  results: SearchFileResult[]
  display: ResultDisplay
  vaultId: string
  activeResultId: string | null
  query: string
  onHitClick: (vaultId: string, filePath: string, line: number) => void
  getResultId: (vaultId: string, filePath: string, line: number) => string
  onReplace?: (filePath: string) => void
  replaceLoading?: boolean
}

/**
 * Renders search results grouped by file for a single vault.
 */
function SearchResultsFileGroups({
  results,
  display,
  vaultId,
  activeResultId,
  query,
  onHitClick,
  getResultId,
  onReplace,
  replaceLoading,
}: SearchResultsFileGroupsProps) {
  return (
    <div className="search-panel__file-groups">
      {results.map((fileResult) => (
        <SearchFileGroup
          key={fileResult.filePath}
          fileResult={fileResult}
          display={display}
          vaultId={vaultId}
          activeResultId={activeResultId}
          query={query}
          onHitClick={onHitClick}
          getResultId={getResultId}
          onReplace={onReplace}
          replaceLoading={replaceLoading}
        />
      ))}
    </div>
  )
}

interface SearchResultsMultiVaultProps {
  vaultResults: Record<string, SearchFileResult[]>
  sortOrder: SearchSortOrder
  parsedQuery: SearchQueryNode | null
  display: ResultDisplay
  vaults: VaultInfo[]
  activeResultId: string | null
  query: string
  onHitClick: (vaultId: string, filePath: string, line: number) => void
  getResultId: (vaultId: string, filePath: string, line: number) => string
  onReplace?: (filePath: string) => void
  replaceLoading?: boolean
  selectedVaultId: string | null
}

/**
 * Renders search results grouped first by vault, then by file.
 * Vault groups are sorted alphabetically by vault name.
 */
function SearchResultsMultiVault({
  vaultResults,
  sortOrder,
  parsedQuery,
  display,
  vaults,
  activeResultId,
  query,
  onHitClick,
  getResultId,
  onReplace,
  replaceLoading,
  selectedVaultId,
}: SearchResultsMultiVaultProps) {
  // Build sorted vault entries
  const sortedVaultEntries = Object.entries(vaultResults)
    .map(([vaultId, results]) => {
      const vault = vaults.find(v => v.id === vaultId)
      return { vaultId, vaultName: vault?.name ?? vaultId, results: sortSearchResults(results, sortOrder, parsedQuery) }
    })
    .sort((a, b) => a.vaultName.localeCompare(b.vaultName))

  return (
    <div className="search-panel__vault-groups">
      {sortedVaultEntries.map(({ vaultId, vaultName, results }) => (
        <div key={vaultId} className="search-panel__vault-group">
          <div className="search-panel__vault-header">
            {vaultName}
          </div>
          {results.map((fileResult) => (
            <SearchFileGroup
              key={`${vaultId}::${fileResult.filePath}`}
              fileResult={fileResult}
              display={display}
              vaultId={vaultId}
              activeResultId={activeResultId}
              query={query}
              onHitClick={onHitClick}
              getResultId={getResultId}
              onReplace={onReplace}
              replaceLoading={replaceLoading}
              isActiveVault={vaultId === selectedVaultId}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

interface SearchFileGroupProps {
  fileResult: SearchFileResult
  display: ResultDisplay
  vaultId: string
  activeResultId: string | null
  query: string
  onHitClick: (vaultId: string, filePath: string, line: number) => void
  getResultId: (vaultId: string, filePath: string, line: number) => string
  onReplace?: (filePath: string) => void
  replaceLoading?: boolean
  /** False for a multi-vault search hit in a vault other than the currently selected one — the explorer-based reveal/rename/delete flow only operates on the selected vault, so those items are hidden. */
  isActiveVault?: boolean
}

/**
 * Renders a collapsible file group with its search hits.
 * Each hit is clickable and navigates to the file at the matched line.
 */
function SearchFileGroup({
  fileResult,
  display,
  vaultId,
  activeResultId,
  query,
  onHitClick,
  getResultId,
  onReplace,
  replaceLoading,
  isActiveVault = true,
}: SearchFileGroupProps) {
  // A click toggles this group; switching "collapse results" resets every group to the new default.
  const [toggle, setToggle] = useState<{ forCollapsed: boolean; open: boolean } | null>(null)
  const expanded = toggle !== null && toggle.forCollapsed === display.collapsed ? toggle.open : !display.collapsed
  const setExpanded = (update: (prev: boolean) => boolean) =>
    setToggle({ forCollapsed: display.collapsed, open: update(expanded) })
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null)
  const longPress = useLongPress()
  const { t } = useTranslation()

  function buildFileGroupMenuItems(): ContextMenuItem[] {
    const firstLine = fileResult.hits[0]?.line ?? 1
    const items: ContextMenuItem[] = [
      { id: 'open', label: t('commonUi.c_sp_open'), icon: <FileText size={14} />, run: () => onHitClick(vaultId, fileResult.filePath, firstLine) },
    ]
    if (isActiveVault) {
      items.push(
        { id: 'reveal', label: 'Im Explorer zeigen', icon: <FolderOpen size={14} />, run: () => revealInExplorer(fileResult.filePath) },
        { id: 'rename', label: 'Umbenennen', icon: <Pencil size={14} />, run: () => renameInExplorer(fileResult.filePath) },
        { id: 'delete', label: t('commonUi.c_sp_delete'), icon: <Trash2 size={14} />, run: () => deleteInExplorer(fileResult.filePath) },
      )
    }
    const file = buildTFileFromPath(fileResult.filePath)
    items.push(...buildPluginMenuItems('file-menu', [file, 'search-context-menu'], 'search-plugin-menu'))
    return items
  }

  return (
    <div className="search-panel__file-group">
      <div className="search-panel__file-header">
        <button
          className="search-panel__file-header-toggle"
          onClick={() => setExpanded(prev => !prev)}
          onContextMenu={(e) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY }) }}
          {...longPress}
          {...(isActiveVault ? hoverPreviewProps('search', fileResult.filePath) : {})}
          title={fileResult.filePath}
          aria-expanded={expanded}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          <FileText size={12} className="search-panel__file-icon" />
          <span className="search-panel__file-name">{fileResult.fileName}</span>
          <span className="search-panel__file-count">{fileResult.hitCount}</span>
        </button>
        {contextMenu && (
          <ContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            items={buildFileGroupMenuItems()}
            onClose={() => setContextMenu(null)}
            onSelect={() => setContextMenu(null)}
          />
        )}
        {onReplace && (
          <button
            className="search-panel__replace-hit-btn"
            onClick={() => onReplace(fileResult.filePath)}
            disabled={replaceLoading}
            title={t('search.replaceFileTitle', { fileName: fileResult.fileName })}
            aria-label={t('search.replaceFileAriaLabel', { fileName: fileResult.fileName })}
          >
            <Replace size={11} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="search-panel__hits">
          {fileResult.hits.map((hit, hitIndex) => {
            const resultId = getResultId(vaultId, fileResult.filePath, hit.line)
            const isActive = resultId === activeResultId
            return (
              <button
                key={`${resultId}::${hitIndex}`}
                className={`search-panel__hit ${isActive ? 'search-panel__hit--active' : ''}`}
                onClick={() => onHitClick(vaultId, fileResult.filePath, hit.line)}
                title={`${fileResult.filePath}:${hit.line}`}
              >
                <span className="search-panel__hit-line">{hit.line}</span>
                <span className="search-panel__hit-text">
                  {display.showContext && hit.contextBefore.map((l, i) => (
                    <span key={`b${i}`} className="search-panel__hit-context">{l}</span>
                  ))}
                  <span className="search-panel__hit-match"><HighlightedText hit={hit} query={query} /></span>
                  {display.showContext && hit.contextAfter.map((l, i) => (
                    <span key={`a${i}`} className="search-panel__hit-context">{l}</span>
                  ))}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

interface HighlightedTextProps {
  hit: SearchHit
  query: string
}

/**
 * Renders the hit's line with its matches highlighted: the server's match ranges when
 * present (every term of the query), else the raw query as a fallback for older servers.
 */
function HighlightedText({ hit, query }: HighlightedTextProps) {
  const text = hit.matchLine
  if (hit.ranges && hit.ranges.length > 0) {
    const parts: ReactNode[] = []
    let pos = 0
    for (const r of [...hit.ranges].sort((a, b) => a.start - b.start)) {
      if (r.start < pos) continue
      if (r.start > pos) parts.push(<span key={`t${pos}`}>{text.slice(pos, r.start)}</span>)
      parts.push(<mark key={`m${r.start}`} className="search-panel__highlight">{text.slice(r.start, r.end)}</mark>)
      pos = r.end
    }
    if (pos < text.length) parts.push(<span key={`t${pos}`}>{text.slice(pos)}</span>)
    return <>{parts}</>
  }
  if (!query) {
    return <>{text}</>
  }

  // Escape regex special characters for plain-text matching
  const escapedQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = text.split(new RegExp(`(${escapedQuery})`, 'gi'))

  return (
    <>
      {parts.map((part, i) => {
        const isMatch = part.toLowerCase() === query.toLowerCase()
        return isMatch ? (
          <mark key={i} className="search-panel__highlight">{part}</mark>
        ) : (
          <span key={i}>{part}</span>
        )
      })}
    </>
  )
}
