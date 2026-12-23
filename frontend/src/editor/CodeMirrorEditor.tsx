import React, { useRef, useEffect, useImperativeHandle, useCallback, useState, useMemo } from 'react'
import { ExternalLink, Copy, FileText, FolderOpen } from 'lucide-react'
import { EditorState, Compartment, Annotation, type Extension } from '@codemirror/state'
import { tableLineNumbers } from './live-preview/table-line-numbers'
import { EditorView, lineNumbers as cmLineNumbers, dropCursor, drawSelection, rectangularSelection, keymap } from '@codemirror/view'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { languages } from '@codemirror/language-data'
import { GFM } from '@lezer/markdown'
import { tokenClassNodePropSource } from './token-class-node-prop'
import { listMarkerClasses } from './list-marker-classes'
// Registers the embedded-editor extension factory the compat layer's fake MarkdownEditor uses.
import './embedded-markdown-extensions'
/**
 * Pre-configured Markdown parser with tokenClassNodeProp set on all NodeTypes.
 * This ensures Lezer trees have the prop values that plugins like Dataview expect.
 * Created at module level (singleton) — reused for all editor instances.
 */
const markdownParserWithProps = (markdownLanguage.parser as unknown as { configure(spec: Record<string, unknown>): unknown }).configure({
  props: [tokenClassNodePropSource],
}) as typeof markdownLanguage.parser

/**
 * Markdown Language instance with our configured parser.
 * Uses Object.create to inherit all Language behavior while swapping the parser.
 */
const markdownLanguageWithProps: typeof markdownLanguage = Object.create(markdownLanguage, {
  parser: { value: markdownParserWithProps, configurable: true },
})
import { search, selectNextOccurrence } from '@codemirror/search'
import { indentListItem, outdentListItem, moveListItemUp, moveListItemDown } from './smart-lists'
import { undo as cmUndo, redo as cmRedo, defaultKeymap, historyKeymap } from '@codemirror/commands'
import { autocompletion, type CompletionSource } from '@codemirror/autocomplete'
import { createMetadataCompletions, createApiMetadataSource } from './suggest/metadata-complete'
import { createLinkCompletions, createEditorLinkSource } from './suggest/link-complete'
import { highlightColorCompletions } from './live-preview/highlight-color-complete'
import type { IEditorHandle, EditorFormattingAction } from './types'
import { createSlatebaseTheme, createSlatebaseHighlightStyle } from './theme'
import { cmSearchPhrases } from './search-phrases'
import { getEditorState, saveEditorState, editorHistoryExtension } from './state-store'
import { registerSyncView, unregisterSyncView, broadcastChanges, remoteSync } from './doc-sync-registry'
import { applyFormatting as applyFormattingAction } from './formatting'
import { inlineTitleExtension, type InlineTitleOptions } from './inline-title'
import { createLivePreviewCompartmentExtension, createLivePreviewField, createLivePreviewClickHandler, createLinkContextMenuHandler, createLinkHoverPreviewHandler, type LivePreviewOptions } from './live-preview'
import { warnOnce } from '../plugins/compat/log'
import { setActiveEditorView, clearActiveEditorView, setActiveEditorContainerEl, getActiveEditorContainerEl, getActiveEditorView, editorContainerElFor, getEmptyPluginExtensionSlots, attachPluginExtensions, getActivePluginCompletions } from './plugin-extensions'
import { editorInfoField, editorEditorField, editorLivePreviewField, livePreviewStateTracker } from './editor-state-fields'
import { setEditorInfo, setEditorEditor, setEditorLivePreview, type EditorFileInfo } from './editor-state-fields'
import { EditorShim } from '../plugins/compat/editor-shim'
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu'
import { buildEditorContextMenuItems } from './editor-context-menu'
import {
  spellcheckExtension, misspelledWordAt, setSpellcheckLanguage, suggestCorrections,
  DEFAULT_SPELLCHECK_LANGUAGE, type SpellcheckLanguage,
} from './spellcheck'
import { buildTFileFromPath } from '../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { revealInExplorer } from '../state/fileNavigation'
import { useAppConfigValue, getAppConfigValue } from '../state/vaultAppConfigStore'
import { htmlToMarkdown } from '../utils/htmlToMarkdown'
import { editorPrefsExtension, type EditorPrefs } from './editor-prefs'
import { loadVimExtension, vimExtensionIfLoaded } from './vim-mode'
import { useLongPress } from '../hooks/useLongPress'
import { codeFolding, foldGutter } from '@codemirror/language'
import { markdownFoldService, withoutNativeHeadingFold } from './folding'
import { foldPersistence, loadFileFolds, restoreFolds, setFoldVault } from './foldPersistence'
import { isEmbeddableFile } from '../utils/internalLink'
import { openExternalUrl } from '../utils/externalUrl'
import { showToast } from '../components/ToastNotification'
import { useTranslation } from '../i18n'
import './live-preview/live-preview.css'
import { clipboardFailure } from '../utils/reportFailure'

/** MIME types accepted for clipboard-paste upload (screenshots and PDF files). */
function isPasteableFile(file: File): boolean {
  return file.type.startsWith('image/') || file.type === 'application/pdf'
}

/**
 * Marks a dispatch that replaces the document to match an externally-changed
 * `content` prop (e.g. a realtime reload after another client/MCP tool saved
 * the file) rather than the user typing. The updateListener checks for this
 * annotation so that sync doesn't get reported back through onContentChange —
 * without it, syncing content would look like a user edit, arming the
 * auto-save debounce and marking the tab's editBuffer non-null, which would
 * then block the *next* realtime reload (see EditMode's "no unsaved edits" guard).
 */
const externalContentSync = Annotation.define<boolean>()

/** Obsidian marker classes the editor puts on its area (`mod-cm6`, plus the two that follow props). */
const OBSIDIAN_EDITOR_AREA_CLASSES = ['mod-cm6', 'is-live-preview', 'is-readable-line-width'] as const

/**
 * Props for the CodeMirror 6 editor component.
 * Replaces the <textarea> in EditMode with a full CM6 EditorView.
 */
export interface CodeMirrorEditorProps {
  /** Current file content (server truth or editBuffer). */
  content: string
  /** Callback on content change (same interface as textarea onChange). */
  onContentChange: (content: string) => void
  /** Whether the editor is read-only. */
  readOnly?: boolean
  /** Unique tab ID for per-tab state management. */
  tabId: string
  /**
   * The editor is embedded in another view (a canvas card), as Obsidian's canvas embeds are: it
   * never becomes the container plugins see as `MarkdownView.containerEl`, so plugin UI meant for
   * the note's own view (Editing Toolbar) does not attach to it. Focusing it still makes it the
   * active editor, so commands act on it.
   */
  embedded?: boolean
  /** File path for language detection and context. */
  filePath?: string
  /** Whether Live Preview mode is active. */
  livePreview?: boolean
  /** Options for the Live Preview extension (vault context, callbacks). */
  livePreviewOptions?: LivePreviewOptions
  /** Whether line numbers should be shown. */
  showLineNumbers?: boolean
  /** Whether the editor content is width-constrained (Obsidian's "readable line length"). Defaults to true. */
  readableLineLength?: boolean
  /** Whether Slatebase's own spellchecker underlines unknown words. */
  spellcheck?: boolean
  /** Dictionary the spellchecker checks against. */
  spellcheckLanguage?: SpellcheckLanguage
  /** Inline title (file name) shown as an editable first line of the document; omit for none. */
  inlineTitle?: InlineTitleOptions | null
  /** Whether bracket auto-close is enabled. */
  bracketAutoClose?: boolean
  /** Plugin extensions to apply (from registerEditorExtension). */
  pluginExtensions?: Extension[]
  /** Plugin autocomplete providers (from registerEditorSuggest). */
  pluginCompletions?: CompletionSource[]
  /** Ref to expose imperative editor API to parent. */
  editorRef?: React.RefObject<IEditorHandle | null>
  /** Optional handler for image/PDF paste from clipboard. Called once per pasted file. */
  onImagePaste?: (file: File) => Promise<{ uploaded: Array<{ fileName: string; path: string }> }>
}

/**
 * CodeMirror 6 editor component.
 * Manages EditorView lifecycle, per-tab state persistence, and exposes
 * imperative handle for toolbar/command palette integration.
 */
export function CodeMirrorEditor({
  content,
  onContentChange,
  readOnly = false,
  tabId,
  embedded = false,
  filePath,
  livePreview = false,
  livePreviewOptions,
  showLineNumbers = false,
  readableLineLength = true,
  spellcheck = true,
  spellcheckLanguage = DEFAULT_SPELLCHECK_LANGUAGE,
  inlineTitle = null,
  bracketAutoClose: _bracketAutoClose,
  pluginExtensions: _pluginExtensions,
  pluginCompletions: _pluginCompletions,
  editorRef,
  onImagePaste,
}: CodeMirrorEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** Read by the focus handler, which is built once per mount. */
  const embeddedRef = useRef(embedded)
  useEffect(() => { embeddedRef.current = embedded }, [embedded])
  const prevTabIdRef = useRef<string>(tabId)
  /** Vault and file the mounted view shows; `foldPersistence` reads it to know where to save folds. */
  const foldTargetRef = useRef<{ vaultId: string; path: string } | null>(null)
  const onContentChangeRef = useRef(onContentChange)
  // The context menu's label for the properties entry, in the current language
  const { t } = useTranslation()

  // The `[[` suggestion source lives as long as the component, so its caches survive extension
  // rebuilds. The effect below keeps its tree, path and client current.
  const [editorLinkSource] = useState(createEditorLinkSource)
  useEffect(() => {
    editorLinkSource.setDeps({
      vaultId: livePreviewOptions?.vaultId ?? '',
      directoryTree: livePreviewOptions?.directoryTree ?? null,
      sourcePath: filePath ?? '',
      apiClient: livePreviewOptions?.apiClient,
    })
  }, [editorLinkSource, livePreviewOptions, filePath])

  const propertiesLabelRef = useRef(t('propertiesInDocument.menuItem'))
  useEffect(() => {
    propertiesLabelRef.current = t('propertiesInDocument.menuItem')
  }, [t])
  // Read by the mount-effect's contextmenu listener, which only re-runs on
  // tabId change — without this ref, toggling line numbers would leave the
  // context menu's checkbox showing the state from whenever the tab was
  // last (re)mounted instead of the current one.
  const showLineNumbersRef = useRef(showLineNumbers)
  // Same reasoning as showLineNumbersRef — the context menu's checkbox needs
  // the current value without re-running the mount-effect's listener.
  const readableLineLengthRef = useRef(readableLineLength)
  const inlineTitleRef = useRef(inlineTitle)
  // Ditto for the spellcheck submenu's checkbox and language radio group.
  const spellcheckRef = useRef(spellcheck)
  const spellcheckLanguageRef = useRef(spellcheckLanguage)
  // Guards the async suggestion fetch: a right-click on a second word (or a
  // closed menu) must not be overwritten by suggestions for the first one.
  const suggestionRequestRef = useRef(0)
  // The paste domEventHandler is baked into the extensions built once per
  // tab mount (see buildExtensions) — read through refs so prop changes
  // don't need a full editor remount to take effect.
  const onImagePasteRef = useRef(onImagePaste)
  const readOnlyRef = useRef(readOnly)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)

  // Compartments for dynamic reconfiguration
  const readOnlyCompartment = useRef(new Compartment())
  // iOS never fires `contextmenu` on a long-press, and Android's selection UI can swallow it: dispatch it ourselves.
  const editorLongPress = useLongPress({ dispatchOnTarget: true })
  const lineNumbersCompartment = useRef(new Compartment())
  const livePreviewCompartment = useRef(new Compartment())
  const spellcheckCompartment = useRef(new Compartment())
  // Vim key bindings (app.json `vimMode`). First in the extension list so they see keys before the other key maps.
  const vimCompartment = useRef(new Compartment())
  const vimMode = useAppConfigValue('vimMode')
  const vimModeRef = useRef(vimMode)
  const editorPrefsCompartment = useRef(new Compartment())
  const inlineTitleCompartment = useRef(new Compartment())

  // The vault's editor preferences (app.json); a stable object so a note is not rebuilt for nothing.
  const tabSize = useAppConfigValue('tabSize')
  const useTab = useAppConfigValue('useTab')
  const autoPairBrackets = useAppConfigValue('autoPairBrackets')
  const autoPairMarkdown = useAppConfigValue('autoPairMarkdown')
  const rightToLeft = useAppConfigValue('rightToLeft')
  const smartIndentList = useAppConfigValue('smartIndentList')
  const showIndentGuide = useAppConfigValue('showIndentGuide')
  const editorPrefs = useMemo<EditorPrefs>(
    () => ({ tabSize, useTab, autoPairBrackets, autoPairMarkdown, rightToLeft, smartIndentList, showIndentGuide }),
    [tabSize, useTab, autoPairBrackets, autoPairMarkdown, rightToLeft, smartIndentList, showIndentGuide],
  )

  // Keep onContentChange ref up to date without recreating extensions
  useEffect(() => {
    onContentChangeRef.current = onContentChange
  }, [onContentChange])

  useEffect(() => {
    showLineNumbersRef.current = showLineNumbers
  }, [showLineNumbers])

  useEffect(() => {
    readableLineLengthRef.current = readableLineLength
  }, [readableLineLength])

  useEffect(() => {
    spellcheckRef.current = spellcheck
    spellcheckLanguageRef.current = spellcheckLanguage
  }, [spellcheck, spellcheckLanguage])

  useEffect(() => {
    onImagePasteRef.current = onImagePaste
  }, [onImagePaste])

  useEffect(() => {
    readOnlyRef.current = readOnly
  }, [readOnly])

  /**
   * Shows a link-specific context menu (Obsidian's `file-menu` for internal
   * wikilinks, `url-menu` for external ones) instead of the generic editor
   * menu — wired into Live Preview's rendered link elements via
   * `LivePreviewOptions.onLinkContextMenu` (see live-preview-extension.ts).
   */
  function handleLinkContextMenu(
    x: number,
    y: number,
    link: { kind: 'internal'; target: string } | { kind: 'external'; url: string },
  ): void {
    if (link.kind === 'external') {
      setContextMenu({
        x, y,
        items: [
          { id: 'open', label: 'Link öffnen', icon: <ExternalLink size={14} />, run: () => { openExternalUrl(link.url) } },
          { id: 'copy', label: 'Link kopieren', icon: <Copy size={14} />, run: () => { void navigator.clipboard.writeText(link.url).catch(clipboardFailure) } },
          ...buildPluginMenuItems('url-menu', [link.url], 'editor-link-url-menu'),
        ],
      })
      return
    }

    const file = buildTFileFromPath(link.target)
    setContextMenu({
      x, y,
      items: [
        { id: 'open', label: 'Öffnen', icon: <FileText size={14} />, run: () => livePreviewOptions?.onInternalLinkClick?.(link.target) },
        { id: 'reveal', label: 'Im Explorer zeigen', icon: <FolderOpen size={14} />, run: () => revealInExplorer(link.target) },
        { id: 'copy', label: 'Link kopieren', icon: <Copy size={14} />, run: () => { void navigator.clipboard.writeText(link.target).catch(clipboardFailure) } },
        ...buildPluginMenuItems('file-menu', [file, 'link-context-menu'], 'editor-link-file-menu'),
      ],
    })
  }

  /**
   * Opens the editor context menu at `x`/`y`, offering spelling corrections for
   * the misspelled word at `pos` (if any).
   *
   * Suggestions are fetched from the spellcheck worker *after* the menu is
   * already on screen and swapped in when they arrive — computing them first
   * would add a visible delay to every right-click on a typo.
   *
   * Shared by the mouse handler and the keyboard-triggered `showContextMenu()`;
   * reads all editor state through refs, so it never needs rebuilding.
   */
  const openContextMenuAt = useCallback((view: EditorView, x: number, y: number, pos: number | null): void => {
    const misspelled = pos === null ? null : misspelledWordAt(view.state, pos)

    const buildItems = (suggestions: string[] | null): ContextMenuItem[] =>
      buildEditorContextMenuItems(view, showLineNumbersRef.current, readableLineLengthRef.current, {
        misspelled,
        suggestions,
        enabled: spellcheckRef.current,
        language: spellcheckLanguageRef.current,
      }, propertiesLabelRef.current)

    setContextMenu({ x, y, items: buildItems(misspelled ? null : []) })
    if (!misspelled) return

    const requestId = ++suggestionRequestRef.current
    void suggestCorrections(misspelled.word).then((suggestions) => {
      // A second right-click, or a closed menu, wins over a late response.
      if (requestId !== suggestionRequestRef.current) return
      setContextMenu((previous) => (previous ? { ...previous, items: buildItems(suggestions) } : previous))
    })
  }, [])

  /**
   * Merges the caller-supplied Live Preview options with the link-context-menu
   * callback above — kept out of `CodeMirrorEditorProps`/`LivePreviewOptions`'s
   * caller-facing shape since it's purely an internal wiring detail of this
   * component, not something a parent needs to configure.
   */
  const buildLivePreviewOptionsWithMenu = useCallback((): LivePreviewOptions => ({
    ...(livePreviewOptions ?? { vaultId: '', directoryTree: null }),
    onLinkContextMenu: handleLinkContextMenu,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [livePreviewOptions])

  /**
   * Build the extensions array for a fresh EditorState.
   */
  const buildExtensions = useCallback((): Extension[] => {
    // Auto-disable Live Preview for files >50,000 chars
    const effectiveLivePreview = livePreview && content.length <= 50000
    if (livePreview && content.length > 50000) {
      warnOnce('CodeMirrorEditor.livePreviewAutoDisabled', '[CodeMirrorEditor] Live Preview auto-disabled: file exceeds 50,000 characters')
    }

    // Collect plugin-provided completions
    const pluginCompletionSources = getActivePluginCompletions()

    const extensions: Extension[] = [
      vimCompartment.current.of(vimModeRef.current ? vimExtensionIfLoaded() : []),
      // Obsidian-compatible StateFields — MUST be before plugin extensions
      // so that plugins can access them via view.state.field() during initialization.
      // Use .init() to provide correct initial values so ViewPlugins that read
      // these fields in their constructor get the right data (not defaults).
      editorInfoField.init(() => ({
        app: (window as unknown as { app?: unknown }).app ?? null,
        file: filePath ? {
          path: filePath,
          basename: filePath.replace(/\.[^.]+$/, '').split('/').pop() ?? '',
          extension: filePath.split('.').pop() ?? 'md',
          name: filePath.split('/').pop() ?? '',
        } : null,
        editor: undefined,
      })),
      editorEditorField,
      editorLivePreviewField.init(() => livePreview),
      // Obsidian's `livePreviewState` plus the pointer tracking that fills it.
      livePreviewStateTracker,
      withoutNativeHeadingFold(markdown({
        base: markdownLanguageWithProps,
        codeLanguages: languages,
        extensions: GFM,
      })),
      createSlatebaseTheme(),
      createSlatebaseHighlightStyle(),
      cmSearchPhrases(),
      // Obsidian's marker class on the editor root (`.cm-editor.cm-s-obsidian`); themes key rules on it.
      // No Slatebase CSS targets it — see OBSIDIAN_EDITOR_AREA_CLASSES below for the container classes.
      EditorView.editorAttributes.of({ class: 'cm-s-obsidian' }),
      EditorView.lineWrapping,
      listMarkerClasses(),
      // Multi-cursor support. CM6 renders only the browser's single native caret
      // unless `drawSelection()` replaces it with drawn selections/cursors, so
      // without it the secondary cursors from the commands below would be invisible.
      // `allowMultipleSelections` permits multi-range selections; `rectangularSelection`
      // + `clickAddsSelectionRange` (Alt) add a cursor at an arbitrary click, matching
      // Obsidian/CM6 defaults. See core-commands.ts for add-cursor-above/below.
      EditorState.allowMultipleSelections.of(true),
      drawSelection(),
      rectangularSelection(),
      EditorView.clickAddsSelectionRange.of((event) => event.altKey),
      // Shows a cursor following the mouse while a file is dragged over the
      // editor, so the drop position (e.g. for an image) is visible before release.
      dropCursor(),
      editorHistoryExtension,
      search(),
      // Markdown-specific fold-by-heading/fold-by-nested-list support for the
      // fold-all/fold-less/fold-more/toggle-fold/unfold-all commands
      // (core-commands.ts) — see folding.ts's module docstring for why this
      // needs a custom foldService instead of CM6's syntax-node-based folding.
      codeFolding(),
      markdownFoldService,
      // Fold chevron next to every heading/list item the service can fold (Obsidian shows it on hover;
      // theme.ts keeps it unobtrusive). Without it a heading could only be folded by command or hotkey.
      foldGutter({
        markerDOM: (open) => {
          const marker = document.createElement('span')
          marker.className = open ? 'cm-fold-marker cm-fold-marker--open' : 'cm-fold-marker cm-fold-marker--closed'
          marker.textContent = open ? '▾' : '▸'
          marker.title = open ? 'Einklappen' : 'Ausklappen'
          return marker
        },
      }),
      foldPersistence(() => foldTargetRef.current),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        const isRemote = update.transactions.some((tr) => tr.annotation(remoteSync))
        // A mirrored change from a sibling pane is neither reported nor
        // re-broadcast — it already came from the registry, and echoing it
        // would loop between the two views forever.
        if (isRemote) return
        const isExternal = update.transactions.some((tr) => tr.annotation(externalContentSync))
        // Report only genuine local edits; an external reload (vault:change)
        // must not arm this tab's auto-save or mark its editBuffer dirty.
        if (!isExternal) onContentChangeRef.current(update.state.doc.toString())
        // Mirror BOTH local edits and external reloads to sibling panes showing
        // the same file: the external reload reaches only the active pane's tab
        // state via the App vault:change handler, so other panes depend on this
        // CM6-level mirror to catch up.
        broadcastChanges(tabId, update.view, update.changes)
      }),
      EditorView.domEventHandlers({
        // With Split Panes several editors are mounted at once; make the one
        // the user focuses the active view, so commands/EditorShim target the
        // pane being worked in rather than whichever mounted last.
        focusin(_event, view) {
          setActiveEditorView(view)
          // The focused editor's container is the one plugins see as MarkdownView.containerEl.
          const containerEl = embeddedRef.current ? null : editorContainerElFor(view)
          if (containerEl && containerEl !== getActiveEditorContainerEl()) setActiveEditorContainerEl(containerEl)
          return false
        },
        paste(event, view) {
          if (readOnlyRef.current) return false
          // autoConvertHtml: turn pasted rich text (clipboard text/html) into Markdown. Runs before
          // the image-paste branch returns, and only when the clipboard carries no files.
          const files = event.clipboardData?.files
          const pasteFiles = files ? Array.from(files).filter(isPasteableFile) : []
          if (pasteFiles.length === 0 && getAppConfigValue('autoConvertHtml')) {
            const html = event.clipboardData?.getData('text/html')
            if (html && html.trim()) {
              const markdown = htmlToMarkdown(html)
              if (markdown) {
                event.preventDefault()
                view.dispatch(view.state.replaceSelection(markdown), { userEvent: 'input.paste' })
                return true
              }
            }
          }
          const onPaste = onImagePasteRef.current
          if (!onPaste) return false
          // Only intercept genuine file pastes (screenshots, copied PDFs) —
          // plain text paste (even from rich sources) carries no File entries.
          if (pasteFiles.length === 0) return false

          event.preventDefault()
          let insertPos = view.state.selection.main.from

          void (async () => {
            for (const file of pasteFiles) {
              try {
                const result = await onPaste(file)
                const embeds = result.uploaded
                  .filter((u) => isEmbeddableFile(u.fileName))
                  .map((u) => `![[${u.fileName}]]`)
                if (embeds.length === 0) continue
                const text = embeds.join('\n')
                view.dispatch({
                  changes: { from: insertPos, insert: text },
                  selection: { anchor: insertPos + text.length },
                })
                insertPos += text.length
              } catch (err) {
                const reason = err instanceof Error ? err.message : 'Upload fehlgeschlagen'
                showToast('error', `"${file.name || 'Zwischenablage'}": ${reason}`)
              }
            }
          })()

          return true
        },
      }),
      readOnlyCompartment.current.of(EditorState.readOnly.of(readOnly)),
      lineNumbersCompartment.current.of(
        showLineNumbers ? [cmLineNumbers(), tableLineNumbers()] : []
      ),
      spellcheckCompartment.current.of(
        spellcheck ? spellcheckExtension() : []
      ),
      editorPrefsCompartment.current.of(editorPrefsExtension(editorPrefs)),
      inlineTitleCompartment.current.of(inlineTitleExtension(inlineTitleRef.current)),
      createLivePreviewCompartmentExtension(
        livePreviewCompartment.current,
        buildLivePreviewOptionsWithMenu(),
        effectiveLivePreview
      ),
      // Plugin-provided CM6 extensions (each in its own Compartment). The slots start
      // empty and are filled by attachPluginExtensions() once the view knows itself
      // (editorEditorField), because plugin ViewPlugin constructors read it.
      ...getEmptyPluginExtensionSlots(),
      // Core key bindings (Enter, Backspace, Tab, undo/redo shortcuts, etc.).
      // Placed after plugin extensions so a plugin's own keymap gets first
      // chance to handle a key and can fall through to these defaults.
      // Mod-d (select next occurrence) is bound explicitly rather than pulling in
      // the whole searchKeymap, whose other bindings would collide with Slatebase's
      // own search/replace panel.
      keymap.of([
        { key: 'Mod-d', run: selectNextOccurrence, preventDefault: true },
        // Smart lists: indenting/moving a list item takes its child items along
        { key: 'Tab', run: indentListItem, shift: outdentListItem },
        { key: 'Alt-ArrowUp', run: moveListItemUp },
        { key: 'Alt-ArrowDown', run: moveListItemDown },
        // Mod-i is Obsidian's key for italic (editor:toggle-italics), not "select parent syntax"
        ...defaultKeymap.filter((binding) => binding.key !== 'Mod-i'),
        ...historyKeymap,
      ]),
    ]

    // Autocompletion: the built-in `==` highlight-color source is always
    // available; plugin-registered completion sources are added when present.
    // `#tag` and frontmatter property names/values come from the vault's metadata index.
    const metadataSource = livePreviewOptions?.vaultId
      ? createApiMetadataSource(livePreviewOptions.apiClient, livePreviewOptions.vaultId, () => livePreviewOptions.typeRegistry)
      : null
    const metadataCompletions = createMetadataCompletions(() => metadataSource, {
      tag: t('editor.suggest.tag'), property: t('editor.suggest.property'), value: t('editor.suggest.value'),
    })
    // `[[` suggests notes, aliases, headings and blocks.
    const linkCompletions = createLinkCompletions(() => (editorLinkSource.hasVault() ? editorLinkSource.source : null), {
      alias: t('editor.suggest.alias'), heading: t('editor.suggest.heading'), block: t('editor.suggest.block'),
    })
    extensions.push(autocompletion({ override: [highlightColorCompletions, linkCompletions, metadataCompletions, ...pluginCompletionSources] }))

    return extensions
  }, [readOnly, showLineNumbers, spellcheck, editorPrefs, livePreview, livePreviewOptions, content, buildLivePreviewOptionsWithMenu, t, editorLinkSource])

  /**
   * Save the current editor state to the store.
   */
  const saveCurrentState = useCallback((id: string) => {
    const view = viewRef.current
    if (!view) return
    saveEditorState(id, {
      state: view.state,
      scrollTop: view.scrollDOM.scrollTop,
      scrollLeft: view.scrollDOM.scrollLeft,
    })
  }, [])

  /**
   * Blurs whatever inside the editor currently holds focus, so a widget-hosted
   * form control gets its blur handler before the view goes away. The
   * frontmatter property inputs commit their draft on blur, and React fires no
   * blur when an input is unmounted — so without this, destroying the view
   * (switching tabs by keyboard, say, with the caret still in a property field)
   * would drop what was typed. Called while the view is still alive, so the
   * resulting transaction still lands.
   */
  const commitFocusedWidgetEdit = useCallback((view: EditorView) => {
    const active = view.dom.ownerDocument.activeElement
    if (active instanceof HTMLElement && active !== view.contentDOM && view.dom.contains(active)) {
      active.blur()
    }
  }, [])

  // Mount / tab switch effect
  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    // Captured here (not re-read in cleanup) so the class removal below always
    // targets the same node the mount branch marked, even if `container` has
    // already been detached from the DOM by the time cleanup runs.
    let editorArea: HTMLElement | null = null

    // If tab changed, save old state
    if (prevTabIdRef.current !== tabId && viewRef.current) {
      commitFocusedWidgetEdit(viewRef.current)
      saveCurrentState(prevTabIdRef.current)
      unregisterSyncView(prevTabIdRef.current, viewRef.current)
      clearActiveEditorView(viewRef.current)
      viewRef.current.destroy()
      viewRef.current = null
    }
    prevTabIdRef.current = tabId

    // If view already exists for current tab, skip creation
    if (viewRef.current) return

    // Restore or create EditorState
    const stored = getEditorState(tabId)
    let state: EditorState

    if (stored) {
      // Restore document content and selection from stored state,
      // but recreate extensions with fresh Compartments to avoid stale references.
      // Fresh Compartment instances on remount ≠ Compartments in stored state,
      // so reconfigure() would fail silently with the old state's compartments.
      state = EditorState.create({
        doc: stored.state.doc,
        selection: stored.state.selection,
        extensions: buildExtensions(),
      })
    } else {
      state = EditorState.create({
        doc: content,
        extensions: buildExtensions(),
      })
    }

    const view = new EditorView({
      state,
      parent: container,
    })

    viewRef.current = view

    // Folds are not part of what a remount carries over, so bring them back
    // from the per-file store (and point saving at this file).
    const foldVaultId = livePreviewOptions?.vaultId
    if (foldVaultId && filePath) {
      foldTargetRef.current = { vaultId: foldVaultId, path: filePath }
      setFoldVault(foldVaultId)
      const savedFolds = loadFileFolds(foldVaultId, filePath)
      if (savedFolds) restoreFolds(view, savedFolds)
    } else {
      foldTargetRef.current = null
    }

    // Join the cross-pane mirror group so edits in another pane showing this
    // same file replay onto this view (and vice versa). See doc-sync-registry.
    registerSyncView(tabId, view)

    // Suppress the browser's native context menu inside the editor in favor
    // of our own (native editing actions + plugin 'editor-menu' items — see
    // editor-context-menu.ts).
    const handleContextMenu = (e: MouseEvent) => {
      // A right-click on a rendered Live Preview link is handled by
      // createLinkContextMenuHandler (live-preview-extension.ts), which runs
      // first (its listener sits on an element inside this container) and
      // calls preventDefault() itself when it shows a link-specific menu —
      // don't also show the generic one in that case.
      if (e.defaultPrevented) return
      e.preventDefault()
      openContextMenuAt(view, e.clientX, e.clientY, view.posAtCoords({ x: e.clientX, y: e.clientY }))
    }
    container.addEventListener('contextmenu', handleContextMenu)

    // Register the active EditorView with the plugin extension manager. An embedded editor only
    // becomes active when it is focused (see `embedded`).
    if (!embedded) setActiveEditorView(view)
    // Expose an ancestor of the mount node as the "MarkdownView.containerEl" that
    // plugins like Editing Toolbar query for an insertion point via
    // containerEl.querySelector('.markdown-source-view'). The marker class goes on
    // cm-editor-wrapper's *parent* rather than cm-editor-wrapper itself: the wrapper
    // has `overflow: hidden` (see live-preview.css), which would clip an
    // absolutely-positioned toolbar bar inserted inside it. containerEl is then the
    // grandparent, since containerEl must be a strict ancestor of the marked element.
    editorArea = container.parentElement
    editorArea?.classList.add('markdown-source-view')
    const ownContainerEl = editorArea?.parentElement ?? editorArea ?? null
    if (!embedded) setActiveEditorContainerEl(ownContainerEl)

    // Initialize Obsidian-compatible StateFields with current context
    const fileInfo: EditorFileInfo = {
      app: (window as unknown as { app?: unknown }).app ?? null,
      file: filePath ? {
        path: filePath,
        basename: filePath.replace(/\.[^.]+$/, '').split('/').pop() ?? '',
        extension: filePath.split('.').pop() ?? 'md',
        name: filePath.split('/').pop() ?? '',
      } : null,
      // Real Obsidian's MarkdownFileInfo.editor is always a live Editor for an
      // open file — plugins that read it via `state.field(editorInfoField)`
      // (rather than the separate editorEditorField) rely on that guarantee
      // without a null-check (obsidian-outliner's Settings.ts does exactly
      // this: `state.field(editorInfoField).editor.getCursor()`). Leaving this
      // undefined broke every such plugin the moment any OTHER plugin's CM6
      // extension triggered a transaction — EditorShim.create() is stateless
      // (proxies to the currently-active view via setActiveEditorView() below,
      // same as editorEditorField), so a fresh instance here is equivalent to
      // the one WorkspaceShim hands out elsewhere.
      editor: EditorShim.create(),
    }
    view.dispatch({
      effects: [
        setEditorInfo.of(fileInfo),
        setEditorEditor.of(view),
        setEditorLivePreview.of(livePreview),
      ],
    })
    attachPluginExtensions(view)

    // Restore scroll position if available
    if (stored) {
      view.scrollDOM.scrollTop = stored.scrollTop
      view.scrollDOM.scrollLeft = stored.scrollLeft
    }

    // Cleanup on unmount
    return () => {
      container.removeEventListener('contextmenu', handleContextMenu)
      if (viewRef.current) {
        commitFocusedWidgetEdit(viewRef.current)
        saveCurrentState(tabId)
        unregisterSyncView(tabId, viewRef.current)
        clearActiveEditorView(viewRef.current)
        // Only give up the container if it is this editor's; another mounted editor (a split
        // pane, a plugin's popover) then becomes the container plugins see.
        if (getActiveEditorContainerEl() === ownContainerEl) {
          const next = getActiveEditorView()
          setActiveEditorContainerEl(next ? editorContainerElFor(next) : null)
        }
        editorArea?.classList.remove('markdown-source-view')
        viewRef.current.destroy()
        viewRef.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabId])

  // Sync the document when `content` changes without the tab itself changing —
  // e.g. a realtime vault:change reload after another client or an MCP tool
  // saved the file externally. Skipped whenever the prop already matches the
  // doc, which is always the case while the user is typing (content mirrors
  // what was just typed), so this never fights the user's own edits or resets
  // the cursor mid-keystroke. The mount effect above already seeds the doc
  // from `content` for a fresh or tab-switched view, so this only fires for a
  // genuine external change to the already-mounted tab.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const currentDoc = view.state.doc.toString()
    if (currentDoc === content) return
    view.dispatch({
      changes: { from: 0, to: currentDoc.length, insert: content },
      annotations: externalContentSync.of(true),
    })
  }, [content])

  // Reconfigure readOnly compartment on prop change
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: readOnlyCompartment.current.reconfigure(
        EditorState.readOnly.of(readOnly)
      ),
    })
  }, [readOnly])

  // Reconfigure lineNumbers compartment on prop change
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({
      effects: lineNumbersCompartment.current.reconfigure(
        showLineNumbers ? [cmLineNumbers(), tableLineNumbers()] : []
      ),
    })
  }, [showLineNumbers])

  // Turn Vim key bindings on or off with `vimMode`. The engine loads on first use; a vault that never
  // enables Vim does not fetch it. A failed load leaves the editor in normal mode and says so.
  useEffect(() => {
    vimModeRef.current = vimMode
    const view = viewRef.current
    if (!view) return
    if (!vimMode) {
      view.dispatch({ effects: vimCompartment.current.reconfigure([]) })
      return
    }
    let cancelled = false
    loadVimExtension().then((extension) => {
      if (cancelled || !vimModeRef.current || viewRef.current !== view) return
      view.dispatch({ effects: vimCompartment.current.reconfigure(extension) })
    }).catch((error: unknown) => {
      warnOnce('editor.vim.load', '[Editor] Vim mode could not be loaded; the editor stays in normal mode.', error)
    })
    return () => { cancelled = true }
  }, [vimMode])

  // Add/remove the spellcheck extension on prop change.
  //
  // The browser's own spellchecker is switched off unconditionally: it draws a
  // second, differently-styled underline under the same words, and its
  // suggestions are unreachable anyway — they live only in the native context
  // menu, which this editor replaces with its own (see handleContextMenu).
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.contentDOM.setAttribute('spellcheck', 'false')
    view.dispatch({
      effects: spellcheckCompartment.current.reconfigure(
        spellcheck ? spellcheckExtension() : []
      ),
    })
  }, [spellcheck])

  // Indentation, automatic pairs and text direction come from the vault's app.json.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: editorPrefsCompartment.current.reconfigure(editorPrefsExtension(editorPrefs)) })
  }, [editorPrefs])

  // Load the selected dictionary. The worker ignores a repeat of the language
  // it already has, so this is free on every render but the first.
  useEffect(() => {
    if (!spellcheck) return
    setSpellcheckLanguage(spellcheckLanguage)
  }, [spellcheck, spellcheckLanguage])

  // Inline title: the widget is rebuilt whenever title, read-only state or rename handler change.
  useEffect(() => {
    inlineTitleRef.current = inlineTitle
    viewRef.current?.dispatch({ effects: inlineTitleCompartment.current.reconfigure(inlineTitleExtension(inlineTitle)) })
  }, [inlineTitle, tabId])

  // Reconfigure livePreview compartment on prop change
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    // Auto-disable Live Preview for files >50,000 chars
    const docLength = view.state.doc.length
    const effectiveLivePreview = livePreview && docLength <= 50000
    if (livePreview && docLength > 50000) {
      warnOnce('CodeMirrorEditor.livePreviewAutoDisabled', '[CodeMirrorEditor] Live Preview auto-disabled: file exceeds 50,000 characters')
    }
    const options = buildLivePreviewOptionsWithMenu()
    view.dispatch({
      effects: livePreviewCompartment.current.reconfigure(
        effectiveLivePreview
          ? [createLivePreviewField(options), createLivePreviewClickHandler(options), createLinkContextMenuHandler(options), createLinkHoverPreviewHandler(options)]
          : []
      ),
    })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePreview, livePreviewOptions])

  // Update editorLivePreviewField StateField when live preview mode changes
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: setEditorLivePreview.of(livePreview) })
  }, [livePreview])

  // Obsidian marker classes on the editor area (the container that already carries `markdown-source-view`).
  // Themes key rules on them — Minimal's table and editor-width rules hang on `.markdown-source-view.mod-cm6`
  // and `.mod-cm6.is-readable-line-width` — but nothing in Slatebase's own CSS targets them, so they change
  // nothing without a theme. The element is owned by EditMode's markup, so the classes are toggled
  // imperatively (like `markdown-source-view` in the mount effect) and removed again on cleanup.
  useEffect(() => {
    const area = containerRef.current?.parentElement
    if (!area) return
    area.classList.add('mod-cm6')
    return () => {
      area.classList.remove(...OBSIDIAN_EDITOR_AREA_CLASSES)
    }
  }, [tabId])

  // The two state-dependent classes follow their props without touching `mod-cm6`, so a setting toggle never
  // shows a transient removal to class observers. `tabId` is a dependency because the effect above clears all
  // three classes when the tab changes.
  useEffect(() => {
    const area = containerRef.current?.parentElement
    if (!area) return
    area.classList.toggle('is-live-preview', livePreview)
    area.classList.toggle('is-readable-line-width', readableLineLength)
  }, [tabId, livePreview, readableLineLength])

  // Expose imperative handle
  useImperativeHandle(editorRef, () => ({
    dispatch(tr) {
      viewRef.current?.dispatch(tr)
    },
    getState() {
      if (!viewRef.current) {
        throw new Error('EditorView not initialized')
      }
      return viewRef.current.state
    },
    getView() {
      return viewRef.current
    },
    focus() {
      viewRef.current?.focus()
    },
    applyFormatting(action: EditorFormattingAction) {
      const view = viewRef.current
      if (view) applyFormattingAction(view, action)
    },
    undo() {
      const view = viewRef.current
      if (view) cmUndo(view)
    },
    redo() {
      const view = viewRef.current
      if (view) cmRedo(view)
    },
    insertAtCursor(text: string) {
      const view = viewRef.current
      if (!view) return
      view.dispatch(view.state.replaceSelection(text))
    },
    insertAtPos(text: string, pos: number) {
      const view = viewRef.current
      if (!view) return
      const clamped = Math.max(0, Math.min(pos, view.state.doc.length))
      view.dispatch({
        changes: { from: clamped, insert: text },
        selection: { anchor: clamped + text.length },
      })
    },
    showContextMenu() {
      const view = viewRef.current
      if (!view) return
      // Same fallback as editor-suggest-popover.ts's position(): coordsAtPos
      // returns null for an off-screen/hidden position (e.g. scrolled out of view).
      const coords = view.coordsAtPos(view.state.selection.main.head) ?? view.dom.getBoundingClientRect()
      openContextMenuAt(view, coords.left, coords.bottom, view.state.selection.main.head)
    },
  }), [openContextMenuAt])

  return (
    <>
      <div
        ref={containerRef}
        className={`cm-editor-wrapper${readableLineLength ? '' : ' cm-full-width'}`}
        {...editorLongPress}
      />
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
          onSelect={() => setContextMenu(null)}
        />
      )}
    </>
  )
}
