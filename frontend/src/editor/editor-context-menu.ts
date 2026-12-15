/**
 * Builds the right-click context menu shown inside the CodeMirror editor.
 *
 * Replaces the browser's native menu (previously shown as-is, since
 * `editor:context-menu` was a no-op core command — see core-commands.ts)
 * with native editing actions plus whatever plugins add via
 * `workspace.on('editor-menu', (menu, editor, info) => menu.addItem(...))`,
 * Obsidian's real event for this (verified against `obsidian.d.ts`).
 *
 * Most formatting/insert/table/line actions below run through
 * `window.app.commands.executeCommandById('editor:<id>')` rather than
 * reimplementing them — those `editor:*` core commands are already
 * registered in core-commands.ts against exactly the active editor
 * (`CommandRegistry.executeCommand()` resolves it via the same
 * `editorContextResolver` a plugin's `editorCallback` gets), so this menu
 * and the command palette/hotkeys stay behaviorally identical for free.
 *
 * @module editor-context-menu
 */
import { createElement } from 'react'
import { translateNow } from '../i18n'
import {
  Scissors, Copy, Clipboard, Link2, MessageSquareQuote, MessageSquareOff,
  Heading1, Heading2, Heading3, Heading4, Heading5, Heading6, Pilcrow, Quote,
  FileText, Hash, Type, Bold, Italic, Strikethrough, Code, Highlighter, Sigma,
  RemoveFormatting, Plus, Table, List, ListOrdered, ListChecks, FileCode,
  Asterisk, Minus, Brackets, Image, TableProperties, Columns3, Rows3,
  AlignLeft, AlignCenter, AlignRight, GripVertical, ArrowUp, ArrowDown,
  Trash2, FileOutput, TextSelect, ClipboardType, StretchHorizontal, SpellCheck, BookPlus, Ban, Languages, ListTree,
} from 'lucide-react'
import type { EditorView } from '@codemirror/view'
import type { ContextMenuItem } from '../components/ContextMenu'
import { applyFormatting } from './formatting'
import { selectAll } from '@codemirror/commands'
import { editorInfoField } from './editor-state-fields'
import { findHeadingSectionAtCursor } from '../state/noteComposer'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { showToast } from '../components/ToastNotification'
import { showPromptDialog } from '../state/dialogBridge'
import { getAppConfigValue } from '../state/vaultAppConfigStore'
import { togglePropertiesInDocument } from '../hooks/propertiesInDocument'
import { HIGHLIGHT_COLORS } from '../plugins/highlight-colors'
import {
  learnWord, ignoreWordForSession, refreshSpellcheck,
  SPELLCHECK_LANGUAGES, SPELLCHECK_LANGUAGE_LABELS,
  type MisspelledWord, type SpellcheckLanguage,
} from './spellcheck'

const ICON_SIZE = 14

/**
 * What the menu needs to know about spelling at the clicked position.
 *
 * `suggestions` is `null` while the worker is still computing them — the menu
 * opens immediately with a placeholder and is rebuilt when they arrive, rather
 * than making the user wait on a right-click (see CodeMirrorEditor.tsx).
 */
export interface SpellcheckMenuContext {
  /** The misspelled word under the pointer, or `null` if there is none. */
  misspelled: MisspelledWord | null
  /** Corrections for that word; `null` means "still loading". */
  suggestions: string[] | null
  /** Whether spellchecking is currently switched on. */
  enabled: boolean
  /** The dictionary being checked against. */
  language: SpellcheckLanguage
}

/** Minimal shape of the plugin-facing `window.app` this module reaches into. */
interface AppShimGlobal {
  app?: {
    commands?: { executeCommandById?: (id: string) => void }
    vault?: {
      getAvailablePath: (basename: string, extension: string) => string
      create: (path: string, content: string) => Promise<unknown>
    }
    workspace?: { openFileDirectly: (path: string) => void }
  }
}

function getApp(): AppShimGlobal['app'] {
  return (window as unknown as AppShimGlobal).app
}

/**
 * Runs an `editor:*` core command (see core-commands.ts) against whichever
 * editor `CommandRegistry` currently considers active — always this view,
 * since a context menu only ever opens on the editor the user right-clicked.
 */
function runCoreCommand(id: string, view: EditorView): void {
  getApp()?.commands?.executeCommandById?.(`editor:${id}`)
  view.focus()
}

/** Best-effort clipboard write — silently ignored if the browser denies permission. */
function copyToClipboard(text: string): void {
  void navigator.clipboard.writeText(text).catch(() => { /* clipboard permission denied — nothing else to do */ })
}

/** Cheap proxy for "the cursor is probably inside a Markdown table": the current line contains a pipe. Mirrors the first check `findTable()` (core-commands.ts) makes before doing real table-boundary detection. */
function isLikelyInTable(view: EditorView): boolean {
  const pos = view.state.selection.main.head
  return view.state.doc.lineAt(pos).text.includes('|')
}

/**
 * Extracts the current selection into a new note in the same folder, replacing
 * it in place with a wikilink to that note — Obsidian's "Extract current
 * selection" (Note Composer). Prompts for the new note's name; a name
 * collision gets a " 1"/" 2"/... suffix via the same `getAvailablePath()`
 * plugins use, rather than silently overwriting an existing note.
 */
async function extractSelectionToNewNote(view: EditorView): Promise<void> {
  const { state } = view
  const sel = state.selection.main
  if (sel.empty) return
  const selectedText = state.sliceDoc(sel.from, sel.to)

  const currentPath = state.field(editorInfoField, false)?.file?.path
  if (!currentPath) return

  const name = await showPromptDialog({ title: translateNow('commonUi.c_ec_newNoteName') })
  if (!name || !name.trim()) return

  const dir = currentPath.includes('/') ? currentPath.slice(0, currentPath.lastIndexOf('/')) : ''
  const basename = dir ? `${dir}/${name.trim()}` : name.trim()

  const app = getApp()
  if (!app?.vault || !app.workspace) return

  const newPath = app.vault.getAvailablePath(basename, 'md')
  try {
    await app.vault.create(newPath, selectedText)
  } catch (err) {
    showToast('error', 'Notiz konnte nicht erstellt werden.')
    console.error('[EditorContextMenu] Extract selection failed:', err)
    return
  }

  view.dispatch({ changes: { from: sel.from, to: sel.to, insert: `[[${name.trim()}]]` } })
  app.workspace.openFileDirectly(newPath)
}

/**
 * Wraps the selection in a colored highlight (`==🔴 selection==`). The leading
 * color emoji is Obsidian 1.14's colored-highlight syntax; a plain
 * `==selection==` (the default yellow) stays on the dedicated menu entry that
 * delegates to the `toggle-highlight` core command. With no selection the menu
 * item is disabled, so `sel.empty` here is only a defensive guard.
 */
function applyColoredHighlight(view: EditorView, emoji: string): void {
  const sel = view.state.selection.main
  if (sel.empty) return
  const selected = view.state.sliceDoc(sel.from, sel.to)
  const insert = `==${emoji} ${selected}==`
  view.dispatch({
    changes: { from: sel.from, to: sel.to, insert },
    // Place the cursor just after the inserted highlight.
    selection: { anchor: sel.from + insert.length },
  })
  view.focus()
}

/**
 * The correction block shown above everything else when the user right-clicks
 * a misspelled word — suggestions first, then the two ways of silencing the
 * word for good ("learn") or for this session ("ignore").
 *
 * Returns `[]` when the click wasn't on a misspelling, which is the common
 * case, so the menu keeps its familiar shape.
 */
function buildSpellingItems(view: EditorView, spellcheck: SpellcheckMenuContext | undefined): ContextMenuItem[] {
  const misspelled = spellcheck?.misspelled
  if (!spellcheck || !misspelled) return []

  const items: ContextMenuItem[] = []

  if (spellcheck.suggestions === null) {
    items.push({ id: 'spell-loading', label: translateNow('commonUi.c_ec_searching'), disabled: true })
  } else if (spellcheck.suggestions.length === 0) {
    items.push({ id: 'spell-none', label: translateNow('commonUi.c_ec_noSuggestions'), disabled: true })
  } else {
    items.push(...spellcheck.suggestions.map((suggestion, index) => ({
      id: `spell-suggestion-${index}`,
      label: suggestion,
      icon: createElement(SpellCheck, { size: ICON_SIZE }),
      run: () => {
        view.dispatch({ changes: { from: misspelled.from, to: misspelled.to, insert: suggestion } })
        view.focus()
      },
    })))
  }

  items.push(
    { id: 'sep-spell-actions', label: '', separator: true },
    {
      id: 'spell-learn',
      label: translateNow('commonUi.c_ec_addDict'),
      icon: createElement(BookPlus, { size: ICON_SIZE }),
      run: () => {
        learnWord(misspelled.word)
        view.focus()
      },
    },
    {
      id: 'spell-ignore',
      label: translateNow('commonUi.c_ec_ignoreAll'),
      icon: createElement(Ban, { size: ICON_SIZE }),
      run: () => {
        ignoreWordForSession(misspelled.word)
        refreshSpellcheck(view)
        view.focus()
      },
    },
    { id: 'sep-spell', label: '', separator: true },
  )

  return items
}

/**
 * The "Rechtschreibprüfung" submenu grouping the on/off switch with the
 * dictionary picker.
 *
 * Both dispatch the same `slatebase:editor-command` window event the command
 * palette uses — the state lives in EditMode's `useSpellcheck()` hook, and this
 * menu only ever holds a plain `EditorView` with no path back up to it.
 */
function buildSpellcheckSettingsItem(spellcheck: SpellcheckMenuContext | undefined): ContextMenuItem {
  const languageItems: ContextMenuItem[] = SPELLCHECK_LANGUAGES.map((language) => ({
    id: `spell-lang-${language}`,
    label: SPELLCHECK_LANGUAGE_LABELS[language],
    checked: spellcheck?.language === language,
    run: () => window.dispatchEvent(new CustomEvent('slatebase:editor-command', {
      detail: { action: 'setSpellcheckLanguage', language },
    })),
  }))

  return {
    id: 'spellcheck',
    label: translateNow('commonUi.c_ec_spell'),
    icon: createElement(Languages, { size: ICON_SIZE }),
    submenu: [
      {
        id: 'toggle-spellcheck',
        label: translateNow('commonUi.c_ec_spellActive'),
        icon: createElement(SpellCheck, { size: ICON_SIZE }),
        checked: spellcheck?.enabled ?? false,
        run: () => window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action: 'toggleSpellcheck' } })),
      },
      { id: 'sep-spell-lang', label: '', separator: true },
      ...languageItems,
    ],
  }
}

export function buildEditorContextMenuItems(
  view: EditorView,
  showLineNumbers: boolean,
  readableLineLength: boolean,
  spellcheck?: SpellcheckMenuContext,
  propertiesLabel = translateNow('commonUi.c_ec_frontmatter'),
): ContextMenuItem[] {
  const { state } = view
  const sel = state.selection.main
  const hasSelection = !sel.empty
  const selectedText = state.sliceDoc(sel.from, sel.to)

  const items: ContextMenuItem[] = [
    ...buildSpellingItems(view, spellcheck),
    {
      id: 'cut',
      label: translateNow('commonUi.c_ec_cut'),
      icon: createElement(Scissors, { size: ICON_SIZE }),
      disabled: !hasSelection,
      run: () => {
        copyToClipboard(selectedText)
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: '' } })
        view.focus()
      },
    },
    {
      id: 'copy',
      label: translateNow('commonUi.c_ec_copy'),
      icon: createElement(Copy, { size: ICON_SIZE }),
      disabled: !hasSelection,
      run: () => copyToClipboard(selectedText),
    },
    {
      id: 'paste',
      label: translateNow('commonUi.c_ec_paste'),
      icon: createElement(Clipboard, { size: ICON_SIZE }),
      run: () => {
        navigator.clipboard.readText().then((text) => {
          view.dispatch(view.state.replaceSelection(text))
          view.focus()
        }).catch(() => { /* clipboard permission denied — nothing else to do */ })
      },
    },
    {
      id: 'paste-plain',
      label: translateNow('commonUi.c_ec_pastePlain'),
      icon: createElement(ClipboardType, { size: ICON_SIZE }),
      run: () => {
        navigator.clipboard.readText().then((text) => {
          view.dispatch(view.state.replaceSelection(text))
          view.focus()
        }).catch(() => { /* clipboard permission denied — nothing else to do */ })
      },
    },
    {
      id: 'select-all',
      label: translateNow('commonUi.c_ec_selectAll'),
      icon: createElement(TextSelect, { size: ICON_SIZE }),
      run: () => { selectAll(view); view.focus() },
    },
    { id: 'sep-clipboard', label: '', separator: true },
    {
      id: 'link',
      label: hasSelection ? translateNow('commonUi.c_ec_createLink') : translateNow('commonUi.c_ec_insertLink'),
      icon: createElement(Link2, { size: ICON_SIZE }),
      run: () => { applyFormatting(view, 'link'); view.focus() },
    },

    // ── Textformatierung ──────────────────────────────────────────────
    {
      id: 'text-format',
      label: translateNow('commonUi.c_ec_textFormat'),
      icon: createElement(Type, { size: ICON_SIZE }),
      submenu: [
        { id: 'bold', label: translateNow('commonUi.c_ec_bold'), icon: createElement(Bold, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-bold', view) },
        { id: 'italic', label: translateNow('commonUi.c_ec_italic'), icon: createElement(Italic, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-italics', view) },
        { id: 'strikethrough', label: translateNow('commonUi.c_ec_strike'), icon: createElement(Strikethrough, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-strikethrough', view) },
        { id: 'inline-code', label: translateNow('commonUi.c_ec_code'), icon: createElement(Code, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-code', view) },
        {
          id: 'highlight',
          label: translateNow('commonUi.c_ec_highlight'),
          icon: createElement(Highlighter, { size: ICON_SIZE }),
          submenu: [
            { id: 'highlight-default', label: translateNow('commonUi.c_ec_highlightYellow'), icon: createElement(Highlighter, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-highlight', view) },
            ...HIGHLIGHT_COLORS.filter((c) => c.emoji !== null).map((c) => ({
              id: `highlight-${c.name}`,
              label: `${c.emoji} ${c.label}`,
              disabled: !hasSelection,
              run: () => applyColoredHighlight(view, c.emoji!),
            })),
          ],
        },
        { id: 'inline-math', label: translateNow('commonUi.c_ec_inlineMath'), icon: createElement(Sigma, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-inline-math', view) },
        { id: 'comment', label: translateNow('commonUi.c_ec_comment'), icon: createElement(MessageSquareOff, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-comments', view) },
        { id: 'sep-clear', label: '', separator: true },
        { id: 'clear-formatting', label: translateNow('commonUi.c_ec_clearFormat'), icon: createElement(RemoveFormatting, { size: ICON_SIZE }), disabled: !hasSelection, run: () => runCoreCommand('clear-formatting', view) },
      ],
    },

    // ── Absatzformat ───────────────────────────────────────────────────
    {
      id: 'paragraph-format',
      label: translateNow('commonUi.c_ec_paragraphFormat'),
      icon: createElement(Pilcrow, { size: ICON_SIZE }),
      submenu: [
        { id: 'heading1', label: translateNow('commonUi.c_ec_h1'), icon: createElement(Heading1, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-1', view) },
        { id: 'heading2', label: translateNow('commonUi.c_ec_h2'), icon: createElement(Heading2, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-2', view) },
        { id: 'heading3', label: translateNow('commonUi.c_ec_h3'), icon: createElement(Heading3, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-3', view) },
        { id: 'heading4', label: translateNow('commonUi.c_ec_h4'), icon: createElement(Heading4, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-4', view) },
        { id: 'heading5', label: translateNow('commonUi.c_ec_h5'), icon: createElement(Heading5, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-5', view) },
        { id: 'heading6', label: translateNow('commonUi.c_ec_h6'), icon: createElement(Heading6, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-6', view) },
        { id: 'heading0', label: translateNow('commonUi.c_ec_h0'), icon: createElement(Pilcrow, { size: ICON_SIZE }), run: () => runCoreCommand('set-heading-0', view) },
        { id: 'sep-quote', label: '', separator: true },
        { id: 'blockquote', label: translateNow('commonUi.c_ec_quote'), icon: createElement(Quote, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-blockquote', view) },
      ],
    },

    // ── Element einfügen ───────────────────────────────────────────────
    {
      id: 'insert-element',
      label: translateNow('commonUi.c_ec_insertElement'),
      icon: createElement(Plus, { size: ICON_SIZE }),
      submenu: [
        { id: 'insert-table', label: translateNow('commonUi.c_ec_table'), icon: createElement(Table, { size: ICON_SIZE }), run: () => runCoreCommand('insert-table', view) },
        { id: 'bullet-list', label: translateNow('commonUi.c_ec_bullets'), icon: createElement(List, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-bullet-list', view) },
        { id: 'numbered-list', label: translateNow('commonUi.c_ec_numbered'), icon: createElement(ListOrdered, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-numbered-list', view) },
        { id: 'task-list', label: translateNow('commonUi.c_ec_tasks'), icon: createElement(ListChecks, { size: ICON_SIZE }), run: () => runCoreCommand('toggle-checklist-status', view) },
        { id: 'codeblock', label: translateNow('commonUi.c_ec_codeBlock'), icon: createElement(FileCode, { size: ICON_SIZE }), run: () => runCoreCommand('insert-codeblock', view) },
        { id: 'mathblock', label: translateNow('commonUi.c_ec_mathBlock'), icon: createElement(Sigma, { size: ICON_SIZE }), run: () => runCoreCommand('insert-mathblock', view) },
        {
          id: 'callout',
          label: translateNow('commonUi.c_ec_callout'),
          icon: createElement(MessageSquareQuote, { size: ICON_SIZE }),
          run: () => { applyFormatting(view, 'callout'); view.focus() },
        },
        { id: 'footnote', label: translateNow('commonUi.c_ec_footnote'), icon: createElement(Asterisk, { size: ICON_SIZE }), run: () => runCoreCommand('insert-footnote', view) },
        { id: 'horizontal-rule', label: translateNow('commonUi.c_ec_rule'), icon: createElement(Minus, { size: ICON_SIZE }), run: () => runCoreCommand('insert-horizontal-rule', view) },
        { id: 'sep-links', label: '', separator: true },
        { id: 'wikilink', label: translateNow('commonUi.c_ec_wikilink'), icon: createElement(Brackets, { size: ICON_SIZE }), run: () => runCoreCommand('insert-wikilink', view) },
        { id: 'embed', label: translateNow('commonUi.c_ec_embed'), icon: createElement(Image, { size: ICON_SIZE }), run: () => runCoreCommand('insert-embed', view) },
        { id: 'tag', label: translateNow('commonUi.c_ec_tag'), icon: createElement(Hash, { size: ICON_SIZE }), run: () => runCoreCommand('insert-tag', view) },
      ],
    },
  ]

  // ── Tabelle bearbeiten (only offered when the cursor is likely inside one) ──
  if (isLikelyInTable(view)) {
    items.push({
      id: 'table-edit',
      label: translateNow('commonUi.c_ec_editTable'),
      icon: createElement(TableProperties, { size: ICON_SIZE }),
      submenu: [
        {
          id: 'table-column',
          label: translateNow('commonUi.c_ec_column'),
          icon: createElement(Columns3, { size: ICON_SIZE }),
          submenu: [
            { id: 'col-before', label: translateNow('commonUi.c_ec_insertBefore'), run: () => runCoreCommand('table-col-before', view) },
            { id: 'col-after', label: translateNow('commonUi.c_ec_insertAfter'), run: () => runCoreCommand('table-col-after', view) },
            { id: 'col-duplicate', label: translateNow('commonUi.c_ec_duplicate'), run: () => runCoreCommand('table-col-copy', view) },
            { id: 'col-delete', label: translateNow('commonUi.c_ec_delete'), icon: createElement(Trash2, { size: ICON_SIZE }), run: () => runCoreCommand('table-col-delete', view) },
            { id: 'sep-col-move', label: '', separator: true },
            { id: 'col-left', label: translateNow('commonUi.c_ec_moveLeft'), run: () => runCoreCommand('table-col-left', view) },
            { id: 'col-right', label: translateNow('commonUi.c_ec_moveRight'), run: () => runCoreCommand('table-col-right', view) },
          ],
        },
        {
          id: 'table-row',
          label: translateNow('commonUi.c_ec_row'),
          icon: createElement(Rows3, { size: ICON_SIZE }),
          submenu: [
            { id: 'row-before', label: translateNow('commonUi.c_ec_insertBefore'), run: () => runCoreCommand('table-row-before', view) },
            { id: 'row-after', label: translateNow('commonUi.c_ec_insertAfter'), run: () => runCoreCommand('table-row-after', view) },
            { id: 'row-duplicate', label: translateNow('commonUi.c_ec_duplicate'), run: () => runCoreCommand('table-row-copy', view) },
            { id: 'row-delete', label: translateNow('commonUi.c_ec_delete'), icon: createElement(Trash2, { size: ICON_SIZE }), run: () => runCoreCommand('table-row-delete', view) },
            { id: 'sep-row-move', label: '', separator: true },
            { id: 'row-up', label: translateNow('commonUi.c_ec_moveUp'), run: () => runCoreCommand('table-row-up', view) },
            { id: 'row-down', label: translateNow('commonUi.c_ec_moveDown'), run: () => runCoreCommand('table-row-down', view) },
          ],
        },
        {
          id: 'table-align',
          label: translateNow('commonUi.c_ec_align'),
          icon: createElement(AlignLeft, { size: ICON_SIZE }),
          submenu: [
            { id: 'align-left', label: translateNow('commonUi.c_ec_left'), icon: createElement(AlignLeft, { size: ICON_SIZE }), run: () => runCoreCommand('table-col-align-left', view) },
            { id: 'align-center', label: translateNow('commonUi.c_ec_center'), icon: createElement(AlignCenter, { size: ICON_SIZE }), run: () => runCoreCommand('table-col-align-center', view) },
            { id: 'align-right', label: translateNow('commonUi.c_ec_right'), icon: createElement(AlignRight, { size: ICON_SIZE }), run: () => runCoreCommand('table-col-align-right', view) },
          ],
        },
      ],
    })
  }

  items.push(
    // ── Zeile ────────────────────────────────────────────────────────
    {
      id: 'line-ops',
      label: translateNow('commonUi.c_ec_row'),
      icon: createElement(GripVertical, { size: ICON_SIZE }),
      submenu: [
        { id: 'line-up', label: translateNow('commonUi.c_ec_moveUp'), icon: createElement(ArrowUp, { size: ICON_SIZE }), run: () => runCoreCommand('swap-line-up', view) },
        { id: 'line-down', label: translateNow('commonUi.c_ec_moveDown'), icon: createElement(ArrowDown, { size: ICON_SIZE }), run: () => runCoreCommand('swap-line-down', view) },
        { id: 'sep-delete', label: '', separator: true },
        { id: 'delete-paragraph', label: translateNow('commonUi.c_ec_deleteParagraph'), icon: createElement(Trash2, { size: ICON_SIZE }), run: () => runCoreCommand('delete-paragraph', view) },
      ],
    },
    { id: 'sep-extract', label: '', separator: true },
    {
      id: 'extract-selection',
      label: translateNow('commonUi.c_ec_extract'),
      icon: createElement(FileOutput, { size: ICON_SIZE }),
      disabled: !hasSelection,
      run: () => { void extractSelectionToNewNote(view) },
    },
    {
      id: 'extract-heading',
      label: translateNow('commonUi.c_ec_extractHeading'),
      icon: createElement(FileOutput, { size: ICON_SIZE }),
      disabled: findHeadingSectionAtCursor(view) === null,
      run: () => { getApp()?.commands?.executeCommandById?.('note-composer:extract-heading') },
    },
    { id: 'sep-copy-md', label: '', separator: true },
    {
      id: 'copy-md',
      label: translateNow('commonUi.c_ec_copyMarkdown'),
      icon: createElement(FileText, { size: ICON_SIZE }),
      run: () => copyToClipboard(hasSelection ? selectedText : state.doc.toString()),
    },
    { id: 'sep-line-numbers', label: '', separator: true },
    {
      id: 'toggle-line-numbers',
      label: translateNow('commonUi.c_ec_lineNumbers'),
      icon: createElement(Hash, { size: ICON_SIZE }),
      checked: showLineNumbers,
      // Reuses the same 'editor:toggle-line-numbers' core command the
      // command palette calls (core-commands-app.ts) — the actual toggle
      // state lives in EditMode's useLineNumbers() hook, reached the same
      // way: a window event, not a prop, since this menu is built from a
      // plain EditorView reference with no path back up to that hook.
      run: () => window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action: 'toggleLineNumbers' } })),
    },
    {
      id: 'toggle-readable-line-length',
      label: translateNow('commonUi.c_ec_readable'),
      icon: createElement(StretchHorizontal, { size: ICON_SIZE }),
      checked: readableLineLength,
      // Same pattern as toggle-line-numbers above: the actual toggle state
      // lives in EditMode's useReadableLineLength() hook, reached via a
      // window event since this menu only has a plain EditorView reference.
      run: () => window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action: 'toggleReadableLineLength' } })),
    },
    {
      id: 'toggle-properties-in-document',
      label: propertiesLabel,
      icon: createElement(ListTree, { size: ICON_SIZE }),
      checked: getAppConfigValue('propertiesInDocument') === 'visible',
      // A vault setting (app.json `propertiesInDocument`): visible <-> hidden; raw YAML is chosen in the settings
      run: () => togglePropertiesInDocument(),
    },
    buildSpellcheckSettingsItem(spellcheck),
  )

  // 'editor-menu' fires with the real Editor + MarkdownFileInfo-shaped info,
  // matching workspace.on('editor-menu', (menu, editor, info) => ...) — both
  // already live on this StateField (see editor-state-fields.ts).
  const info = state.field(editorInfoField, false)
  if (info?.editor) {
    items.push(...buildPluginMenuItems('editor-menu', [info.editor, info], 'editor-menu'))
  }

  return items
}
