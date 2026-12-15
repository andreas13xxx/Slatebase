import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { history } from '@codemirror/commands'
import { EditorShim, setEditorViewAccessor } from './editor-shim'
import { CommandRegistry } from './command-registry'
import { registerCoreEditorCommands } from './core-commands'
import { registerCoreAppCommands, type CoreAppCommandHandlers } from './core-commands-app'
import * as ToastNotificationModule from '../../components/ToastNotification'

/**
 * Every command ID of a real Obsidian 1.x desktop with all core plugins on
 * (`Object.keys(app.commands.commands)`, read 2026-12-15). Slatebase must register each one, so a plugin
 * that looks a command up or runs it by ID finds what it finds in Obsidian.
 */
const OBSIDIAN_COMMAND_IDS = `
editor:save-file editor:download-attachments editor:follow-link editor:open-link-in-new-leaf
editor:open-link-in-new-window workspace:toggle-pin editor:open-link-in-new-split editor:focus-top
editor:focus-bottom editor:focus-left editor:focus-right workspace:split-vertical workspace:split-horizontal
workspace:toggle-stacked-tabs workspace:edit-file-title workspace:copy-path workspace:copy-full-path
workspace:copy-url workspace:undo-close-pane workspace:export-pdf editor:rename-heading
workspace:open-in-new-window workspace:move-to-new-window workspace:next-tab workspace:goto-tab-1
workspace:goto-tab-2 workspace:goto-tab-3 workspace:goto-tab-4 workspace:goto-tab-5 workspace:goto-tab-6
workspace:goto-tab-7 workspace:goto-tab-8 workspace:goto-last-tab workspace:previous-tab workspace:new-tab
workspace:new-window workspace:close workspace:close-window workspace:close-others workspace:close-tab-group
workspace:close-others-tab-group workspace:show-trash mobile:quick-action app:go-back app:go-forward
app:open-vault app:switch-vault app:open-another-vault theme:toggle-light-dark theme:switch app:open-settings
app:show-release-notes markdown:toggle-preview markdown:add-metadata-property markdown:add-alias
markdown:clear-metadata-properties app:delete-file app:toggle-ribbon editor:toggle-readable-line-length
editor:toggle-line-numbers app:toggle-left-sidebar app:toggle-right-sidebar app:toggle-default-new-pane-mode
app:open-help app:reload app:migrate-frontmatter app:show-debug-info app:increase-font-size
app:decrease-font-size app:open-sandbox-vault app:open-file window:toggle-always-on-top window:zoom-in
window:zoom-out window:reset-zoom file-explorer:new-file file-explorer:new-file-in-current-tab
file-explorer:new-file-in-new-pane open-with-default-app:open file-explorer:move-file
file-explorer:duplicate-file open-with-default-app:show editor:toggle-source editor:open-search
editor:open-search-replace editor:focus editor:toggle-fold-properties editor:toggle-fold editor:fold-all
editor:unfold-all editor:fold-less editor:fold-more editor:insert-wikilink editor:insert-embed
editor:insert-link editor:insert-tag editor:set-heading editor:set-heading-0 editor:set-heading-1
editor:set-heading-2 editor:set-heading-3 editor:set-heading-4 editor:set-heading-5 editor:set-heading-6
editor:toggle-bold editor:toggle-italics editor:toggle-strikethrough editor:toggle-highlight
editor:toggle-highlight-red editor:toggle-highlight-orange editor:toggle-highlight-yellow
editor:toggle-highlight-green editor:toggle-highlight-blue editor:toggle-highlight-purple editor:toggle-code
editor:toggle-inline-math editor:toggle-blockquote editor:toggle-comments editor:clear-formatting
editor:toggle-bullet-list editor:toggle-numbered-list editor:toggle-checklist-status
editor:cycle-list-checklist editor:insert-callout editor:insert-codeblock editor:insert-horizontal-rule
editor:insert-mathblock editor:insert-table editor:insert-footnote editor:indent-list editor:unindent-list
editor:swap-line-up editor:swap-line-down editor:attach-file editor:delete-paragraph
editor:add-cursor-below editor:add-cursor-above editor:toggle-spellcheck editor:table-row-before
editor:table-row-after editor:table-row-up editor:table-row-down editor:table-row-copy
editor:table-row-delete editor:table-col-before editor:table-col-after editor:table-col-left
editor:table-col-right editor:table-col-copy editor:table-col-delete editor:table-col-align-left
editor:table-col-align-center editor:table-col-align-right editor:context-menu file-explorer:open
file-explorer:reveal-active-file file-explorer:new-folder global-search:open switcher:open graph:open
graph:open-local graph:animate backlink:open backlink:open-backlinks backlink:toggle-backlinks-in-document
canvas:new-file canvas:export-as-image canvas:jump-to-group canvas:convert-to-file outgoing-links:open
outgoing-links:open-for-current tag-pane:open properties:open properties:open-local daily-notes
daily-notes:goto-prev daily-notes:goto-next insert-template insert-current-date insert-current-time
note-composer:merge-file note-composer:split-file note-composer:extract-heading command-palette:open
bookmarks:open bookmarks:bookmark-current-view bookmarks:bookmark-current-search
bookmarks:unbookmark-current-view bookmarks:bookmark-current-section bookmarks:bookmark-current-heading
bookmarks:bookmark-all-tabs outline:open outline:open-for-current file-recovery:open sync:setup
sync:view-version-history sync:open-sync-view sync:open-sync-log bases:new-file bases:insert
bases:copy-table bases:change-view bases:add-view bases:add-item audio-recorder:start audio-recorder:stop
zk-prefixer insert-unique-link footnotes:open slides:start publish:view-changes publish:publish-file
publish:open-in-live-site webviewer:open webviewer:search webviewer:open-history webviewer:toggle-reader-mode
webviewer:focus-address-bar webviewer:zoom-in webviewer:zoom-reset webviewer:zoom-out webviewer:save-to-vault
workspaces:load workspaces:save workspaces:save-and-load workspaces:open-modal random-note
`.split(/\s+/).filter(Boolean)

describe('Obsidian command IDs', () => {
  let view: EditorView
  let editor: EditorShim
  let registry: CommandRegistry
  let handlers: Record<string, ReturnType<typeof vi.fn>>

  const setDoc = (doc: string) => {
    view.setState(EditorState.create({ doc, extensions: [history()] }))
  }

  beforeEach(() => {
    view = new EditorView({ state: EditorState.create({ doc: '', extensions: [history()] }), parent: document.body })
    setEditorViewAccessor(() => view)
    editor = new EditorShim()
    registry = new CommandRegistry()
    registry.setEditorContextResolver(() => ({ editor, file: { path: 'note.md', basename: 'note', extension: 'md' } }))
    handlers = {
      onCreateUniqueNote: vi.fn(),
      onLoadWorkspace: vi.fn(),
      onOpenQuickSwitcher: vi.fn(),
    }
    registerCoreEditorCommands(registry, 'en')
    registerCoreAppCommands(registry, () => handlers as unknown as CoreAppCommandHandlers, 'en')
  })

  afterEach(() => {
    view.destroy()
    setEditorViewAccessor(() => null)
    vi.restoreAllMocks()
  })

  it('registers every command a real Obsidian has', () => {
    const missing = OBSIDIAN_COMMAND_IDS.filter((id) => registry.getCommand(id) === undefined)
    expect(missing).toEqual([])
  })

  it('wraps a selection in a colored highlight and takes it off again', () => {
    setDoc('hello world')
    editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 5 })
    registry.executeCommand('editor:toggle-highlight-red')
    expect(editor.getValue()).toBe('==🔴 hello== world')

    editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 12 })
    registry.executeCommand('editor:toggle-highlight-red')
    expect(editor.getValue()).toBe('hello world')
  })

  it('opens an empty colored highlight with the cursor inside when nothing is selected', () => {
    setDoc('')
    registry.executeCommand('editor:toggle-highlight-blue')
    expect(editor.getValue()).toBe('==🔵 ==')
    expect(editor.getCursor().ch).toBe(5)
  })

  it('toggle-highlight-yellow is the plain highlight', () => {
    setDoc('text')
    editor.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 4 })
    registry.executeCommand('editor:toggle-highlight-yellow')
    expect(editor.getValue()).toBe('==text==')
  })

  it('zk-prefixer creates a unique note, like Obsidian\'s unique note creator', () => {
    registry.executeCommand('zk-prefixer')
    expect(handlers.onCreateUniqueNote).toHaveBeenCalledTimes(1)
  })

  it('opens the workspaces modal for open-modal and save-and-load, and the quick switcher for app:open-file', () => {
    registry.executeCommand('workspaces:open-modal')
    registry.executeCommand('workspaces:save-and-load')
    registry.executeCommand('app:open-file')
    expect(handlers.onLoadWorkspace).toHaveBeenCalledTimes(2)
    expect(handlers.onOpenQuickSwitcher).toHaveBeenCalledTimes(1)
  })

  it('says why a command without a counterpart does nothing', () => {
    const toast = vi.spyOn(ToastNotificationModule, 'showToast').mockImplementation(() => undefined as never)
    registry.executeCommand('sync:setup')
    expect(toast).toHaveBeenCalledTimes(1)
    expect(String(toast.mock.calls[0]?.[1])).toContain('Obsidian Sync')
  })
})
