/**
 * File-action entries shared by the tab-header menu and the pane "…" menu.
 *
 * Each entry runs an existing core command (the same ids the command palette
 * uses), so the menus never grow a second implementation of an action.
 *
 * @module file-command-menu
 */
import { createElement } from 'react'
import {
  Bookmark, Merge, ListPlus, FileDown, Search, Replace, Copy, History, Network, Link2,
  ListTree, ArrowUpRight, Table, Link,
} from 'lucide-react'
import { translateNow } from '../i18n'
import type { ContextMenuItem } from './ContextMenu'

const ICON_SIZE = 14

/** Runs a registered core command (Obsidian command id) against the active file. */
export function executeCoreCommand(commandId: string): void {
  const app = (window as unknown as { app?: { commands?: { executeCommandById?: (id: string) => boolean } } }).app
  app?.commands?.executeCommandById?.(commandId)
}

/** Options for {@link buildFileCommandItems}. */
export interface FileCommandMenuOptions {
  /** Runs a core command id; the caller makes sure the right tab is active first. */
  run: (commandId: string) => void
  /** True for a Markdown note; editor-only entries are left out otherwise. */
  markdown: boolean
}

/**
 * Builds the file-action block: bookmark, merge, properties, PDF, search,
 * replace, copy path, version history and the "open linked view" submenu.
 */
export function buildFileCommandItems({ run, markdown }: FileCommandMenuOptions): ContextMenuItem[] {
  const icon = (Icon: typeof Bookmark) => createElement(Icon, { size: ICON_SIZE })
  const cmd = (id: string, labelKey: Parameters<typeof translateNow>[0], Icon: typeof Bookmark, commandId: string): ContextMenuItem => ({
    id,
    label: translateNow(labelKey),
    icon: icon(Icon),
    run: () => run(commandId),
  })

  const items: ContextMenuItem[] = [
    { id: 'fc-sep-file', label: '', separator: true },
    cmd('fc-bookmark', 'commonUi.c_fm_bookmark', Bookmark, 'bookmarks:bookmark-current-view'),
  ]
  if (markdown) {
    items.push(
      cmd('fc-merge', 'commonUi.c_fm_merge', Merge, 'note-composer:merge-file'),
      cmd('fc-add-property', 'commonUi.c_fm_addProperty', ListPlus, 'markdown:add-metadata-property'),
      cmd('fc-export-pdf', 'commonUi.c_fm_exportPdf', FileDown, 'workspace:export-pdf'),
      { id: 'fc-sep-search', label: '', separator: true },
      cmd('fc-search', 'commonUi.c_fm_search', Search, 'editor:open-search'),
      cmd('fc-replace', 'commonUi.c_fm_replace', Replace, 'editor:open-search-replace'),
    )
  }
  items.push(
    { id: 'fc-sep-path', label: '', separator: true },
    {
      id: 'fc-copy-path',
      label: translateNow('commonUi.c_fm_copyPath'),
      icon: icon(Copy),
      submenu: [
        cmd('fc-path-vault', 'commonUi.c_fm_pathVault', Copy, 'workspace:copy-path'),
        cmd('fc-path-full', 'commonUi.c_fm_pathFull', Copy, 'workspace:copy-full-path'),
        cmd('fc-path-url', 'commonUi.c_tm_copyLink', Link, 'workspace:copy-url'),
      ],
    },
    { id: 'fc-sep-linked', label: '', separator: true },
    cmd('fc-versions', 'commonUi.c_fm_versions', History, 'file-recovery:open'),
    {
      id: 'fc-linked-view',
      label: translateNow('commonUi.c_fm_linkedView'),
      icon: icon(Link2),
      submenu: [
        cmd('fc-local-graph', 'commonUi.c_fm_localGraph', Network, 'graph:open-local'),
        cmd('fc-backlinks', 'commonUi.c_fm_backlinks', ArrowUpRight, 'backlink:open-backlinks'),
        cmd('fc-outgoing', 'commonUi.c_fm_outgoing', ArrowUpRight, 'outgoing-links:open-for-current'),
        cmd('fc-properties', 'commonUi.c_fm_properties', Table, 'properties:open-local'),
        cmd('fc-outline', 'commonUi.c_fm_outline', ListTree, 'outline:open-for-current'),
      ],
    },
  )
  if (markdown) {
    items.push(cmd('fc-backlinks-doc', 'commonUi.c_fm_backlinksInDoc', ArrowUpRight, 'backlink:toggle-backlinks-in-document'))
  }
  return items
}
