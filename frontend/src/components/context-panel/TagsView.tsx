/**
 * TagsView component for the Context Panel.
 *
 * Displays all tags found in the vault, sorted alphabetically (case-insensitive),
 * with occurrence counts. Nested tags (`#Rezepte/Hauptspeise`) are grouped into
 * the tree their names describe, so a family of tags collapses into one row.
 * Clicking a tag expands it to show the list of files containing that tag.
 * Clicking a file opens it in a new editor tab.
 *
 * Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7
 */

import { useMemo, useRef, useState } from 'react'
import {
  ArrowDownAZ,
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  ArrowDownZA,
  ChevronDown,
  ChevronRight,
  FileText,
  List,
  ListTree,
  Search,
  X,
} from 'lucide-react'
import { useTranslation } from '../../i18n'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { showPromptDialog } from '../../state/dialogBridge'
import { showToast } from '../ToastNotification'
import type { TagEntry } from '../../state/documentPanelData'
import {
  buildTagTree,
  canNestTag,
  filterTagTree,
  flattenTagTree,
  parseTagName,
  tagNameUnder,
  type TagSortOrder,
  type TagTreeNode,
} from './utils/tagTree'
import './TagsView.css'

// ─── Props ───────────────────────────────────────────────────────────────────

export interface TagsViewProps {
  /** All tags in the vault with occurrence counts */
  tags: TagEntry[]
  /** Whether tags are currently being loaded */
  loading: boolean
  /** Currently expanded tag name, or null if none expanded */
  expandedTag: string | null
  /** Files containing the expanded tag */
  tagFiles: string[]
  /** Callback when a tag is clicked — parent handles toggle + fetching files */
  onTagClick: (tagName: string) => void
  /** Callback when a file in the expanded list is clicked — opens in editor */
  onFileClick: (filePath: string) => void
  /** Whether the user may change notes — gates "Rename", "Move to" and drag-and-drop nesting. */
  canWrite?: boolean
  /** Renames a tag (nested tags follow) in every note. Names without `#`. */
  onTagRename?: (from: string, to: string) => Promise<void>
}

type TagViewMode = 'tree' | 'list'

const SORT_ORDERS: readonly TagSortOrder[] = ['name-asc', 'name-desc', 'count-desc', 'count-asc']

const SORT_ICONS = {
  'name-asc': ArrowDownAZ,
  'name-desc': ArrowDownZA,
  'count-desc': ArrowDownWideNarrow,
  'count-asc': ArrowDownNarrowWide,
} as const satisfies Record<TagSortOrder, unknown>

const VIEW_MODES: readonly TagViewMode[] = ['tree', 'list']
const VIEW_ICONS = { tree: ListTree, list: List } as const satisfies Record<TagViewMode, unknown>

type OpenMenu = { kind: 'sort' | 'view'; x: number; y: number }

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Returns a display name for a file path by stripping the .md extension.
 * Non-.md files are displayed as-is.
 */
function getFileDisplayName(filePath: string): string {
  if (filePath.endsWith('.md')) {
    return filePath.slice(0, -3)
  }
  return filePath
}

/** Every ancestor path of a nested tag: `a/b/c` → `['a', 'a/b']`. */
function ancestorsOf(tagName: string): string[] {
  const segments = tagName.split('/')
  const result: string[] = []
  let path = ''
  for (const segment of segments.slice(0, -1)) {
    path = path === '' ? segment : `${path}/${segment}`
    result.push(path)
  }
  return result
}

// ─── Component ───────────────────────────────────────────────────────────────

export function TagsView({
  tags,
  loading,
  expandedTag,
  tagFiles,
  onTagClick,
  onFileClick,
  canWrite = false,
  onTagRename,
}: TagsViewProps) {
  const { t } = useTranslation()

  const [sortOrder, setSortOrder] = useState<TagSortOrder>('name-asc')
  const [viewMode, setViewMode] = useState<TagViewMode>('tree')
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [tagMenu, setTagMenu] = useState<{ x: number; y: number; tag: string } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  // The tag being dragged: `dataTransfer` cannot be read while a drag is still over a row.
  const draggedTagRef = useRef<string | null>(null)
  const canRename = canWrite && onTagRename !== undefined
  const sortButtonRef = useRef<HTMLButtonElement>(null)
  const viewButtonRef = useRef<HTMLButtonElement>(null)
  // The menu closes itself on the mousedown of a click on its own button; the
  // click that follows must not open it again, or the button could never close it.
  // The mousedown handler still sees the menu as open and records that here.
  const openAtMousedownRef = useRef<OpenMenu['kind'] | null>(null)

  const fullTree = useMemo(() => buildTagTree(tags, sortOrder), [tags, sortOrder])
  const filtering = query.trim().replace(/^#/, '') !== ''
  // The tree shows what matches plus the way down to it; the list shows only
  // tags that carry notes themselves, so a branch-only row never appears there.
  const tree = useMemo(
    () => (viewMode === 'list' ? flattenTagTree(fullTree, query, sortOrder) : filterTagTree(fullTree, query)),
    [fullTree, query, sortOrder, viewMode],
  )

  // Branches start collapsed — a nested family reading as one `#Rezepte (12)`
  // row is the point of the tree. A vault with only flat tags has no branches
  // at all and looks exactly as it did.
  const [openBranches, setOpenBranches] = useState<ReadonlySet<string>>(() => new Set())

  // A tag whose file list is open has to be visible, even when the click came
  // from outside this panel — clicking `#Rezepte/Hauptspeise` in the rendered
  // document expands it here (see ViewMode's onTagClick).
  const revealed = useMemo(
    // Lower-cased: branch names keep the first spelling met, the clicked tag may differ.
    () => new Set(expandedTag === null ? [] : ancestorsOf(expandedTag).map((name) => name.toLowerCase())),
    [expandedTag],
  )

  // While filtering, branches stay open so a match deep in the tree is visible.
  const isBranchOpen = (name: string): boolean => filtering || openBranches.has(name) || revealed.has(name.toLowerCase())

  function toggleBranch(name: string): void {
    // Collapsing a branch has to take the file list inside it along, or the
    // chevron would be a dead control: `revealed` holds the branch open.
    if (revealed.has(name.toLowerCase()) && expandedTag !== null) {
      onTagClick(expandedTag)
    }
    setOpenBranches((previous) => {
      const next = new Set(previous)
      if (!next.delete(name)) next.add(name)
      return next
    })
  }

  /** Asks for a name and renames `tag` to it. */
  async function promptRename(tag: string): Promise<void> {
    if (onTagRename === undefined) return
    const answer = await showPromptDialog({
      title: t('contextPanel.tags.renameTitle'),
      label: t('contextPanel.tags.renameLabel', { tag }),
      defaultValue: tag,
      confirmLabel: t('contextPanel.tags.rename'),
    })
    if (answer === null) return
    const next = parseTagName(answer)
    if (next === null) {
      showToast('error', t('contextPanel.tags.invalidName'))
      return
    }
    if (next !== tag) await onTagRename(tag, next)
  }

  /** Asks for the parent tag and moves `tag` under it (an empty answer = top level). */
  async function promptMove(tag: string): Promise<void> {
    if (onTagRename === undefined) return
    const parent = tag.includes('/') ? tag.slice(0, tag.lastIndexOf('/')) : ''
    const answer = await showPromptDialog({
      title: t('contextPanel.tags.moveTitle'),
      label: t('contextPanel.tags.moveLabel', { tag }),
      defaultValue: parent,
      confirmLabel: t('contextPanel.tags.moveTo'),
    })
    if (answer === null) return
    const target = answer.trim() === '' ? '' : parseTagName(answer)
    if (target === null) {
      showToast('error', t('contextPanel.tags.invalidName'))
      return
    }
    const next = tagNameUnder(tag, target)
    if (next !== tag) await onTagRename(tag, next)
  }

  const tagMenuItems: ContextMenuItem[] = [
    { id: 'rename', label: t('contextPanel.tags.rename') },
    { id: 'move', label: t('contextPanel.tags.moveTo') },
  ]

  const SortIcon = SORT_ICONS[sortOrder]
  const ViewIcon = VIEW_ICONS[viewMode]

  const sortItems: ContextMenuItem[] = SORT_ORDERS.map((order) => {
    const Icon = SORT_ICONS[order]
    return {
      id: order,
      label: t(`contextPanel.tags.sort.${order}`),
      icon: <Icon size={14} aria-hidden="true" />,
      checked: order === sortOrder,
    }
  })
  const viewItems: ContextMenuItem[] = VIEW_MODES.map((mode) => {
    const Icon = VIEW_ICONS[mode]
    return {
      id: mode,
      label: t(`contextPanel.tags.view.${mode}`),
      icon: <Icon size={14} aria-hidden="true" />,
      checked: mode === viewMode,
    }
  })

  /** Opens a dropdown menu directly below the button that was clicked. */
  function openMenu(kind: OpenMenu['kind'], button: HTMLElement | null): void {
    const wasOpen = openAtMousedownRef.current === kind
    openAtMousedownRef.current = null
    if (wasOpen) return
    const rect = button?.getBoundingClientRect()
    setMenu({ kind, x: rect?.left ?? 0, y: (rect?.bottom ?? 0) + 2 })
  }

  // Loading state
  if (loading) {
    return (
      <div className="context-panel-tags-view context-panel-tags-view--loading">
        <p className="context-panel-tags-placeholder">
          {t('common.loading')}
        </p>
      </div>
    )
  }

  // Empty state
  if (fullTree.length === 0) {
    return (
      <div className="context-panel-tags-view context-panel-tags-view--empty">
        <p className="context-panel-tags-placeholder">
          {t('contextPanel.tags.empty')}
        </p>
      </div>
    )
  }

  function renderNodes(nodes: TagTreeNode[], depth: number) {
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0
      const branchOpen = hasChildren && isBranchOpen(node.name)
      const isExpanded = expandedTag === node.name
      // A node no note carries directly (`Rezepte` when only
      // `#Rezepte/Hauptspeise` exists) has no file list to open, so its row
      // works the chevron instead.
      const opensFiles = node.count > 0

      return (
        <li key={node.name} className="context-panel-tags-item">
          <div
            className={`context-panel-tags-row${dropTarget === node.name ? ' context-panel-tags-row--drop-target' : ''}`}
            style={{ paddingLeft: `${depth * 0.75}rem` }}
            draggable={canRename}
            onContextMenu={canRename ? (e) => {
              e.preventDefault()
              setTagMenu({ x: e.clientX, y: e.clientY, tag: node.name })
            } : undefined}
            onDragStart={canRename ? (e) => {
              draggedTagRef.current = node.name
              e.dataTransfer.effectAllowed = 'move'
              e.dataTransfer.setData('text/plain', `#${node.name}`)
            } : undefined}
            onDragEnd={canRename ? () => {
              draggedTagRef.current = null
              setDropTarget(null)
            } : undefined}
            onDragOver={canRename ? (e) => {
              const dragged = draggedTagRef.current
              if (dragged === null || !canNestTag(dragged, node.name)) return
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
              if (dropTarget !== node.name) setDropTarget(node.name)
            } : undefined}
            onDragLeave={canRename ? () => { if (dropTarget === node.name) setDropTarget(null) } : undefined}
            onDrop={canRename ? (e) => {
              const dragged = draggedTagRef.current
              draggedTagRef.current = null
              setDropTarget(null)
              if (dragged === null || onTagRename === undefined || !canNestTag(dragged, node.name)) return
              e.preventDefault()
              void onTagRename(dragged, tagNameUnder(dragged, node.name))
            } : undefined}
          >
            {hasChildren ? (
              <button
                className="context-panel-tags-toggle"
                onClick={() => toggleBranch(node.name)}
                aria-expanded={branchOpen}
                aria-label={t(
                  branchOpen ? 'contextPanel.tags.collapseBranch' : 'contextPanel.tags.expandBranch',
                  { tag: node.name },
                )}
              >
                {branchOpen ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronRight size={12} aria-hidden="true" />}
              </button>
            ) : (
              <span className="context-panel-tags-toggle-spacer" aria-hidden="true" />
            )}
            <button
              className={`context-panel-tags-button${isExpanded ? ' context-panel-tags-button--expanded' : ''}`}
              onClick={() => (opensFiles ? onTagClick(node.name) : toggleBranch(node.name))}
              title={`#${node.name} (${node.totalCount})`}
              aria-expanded={opensFiles ? isExpanded : branchOpen}
            >
              <span className="context-panel-tags-name">
                {viewMode === 'list' ? `#${node.name}` : depth === 0 ? `#${node.segment}` : node.segment}
              </span>
              <span className="context-panel-tags-count">({node.totalCount})</span>
            </button>
          </div>

          {isExpanded && (
            <ul className="context-panel-tags-files" style={{ paddingLeft: `${depth * 0.75 + 1}rem` }}>
              {tagFiles.map((filePath) => (
                <li key={filePath} className="context-panel-tags-file-item">
                  <button
                    className="context-panel-tags-file-button"
                    onClick={() => onFileClick(filePath)}
                    title={filePath}
                  >
                    <FileText size={12} className="context-panel-tags-icon" aria-hidden="true" />
                    <span className="context-panel-tags-file-name">{getFileDisplayName(filePath)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {branchOpen && (
            <ul className="context-panel-tags-list">
              {renderNodes(node.children, depth + 1)}
            </ul>
          )}
        </li>
      )
    })
  }

  return (
    <div className="context-panel-tags-view">
      <div className="context-panel-tags-tools">
        <div className="context-panel-tags-search-box">
          <Search size={13} className="context-panel-tags-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="context-panel-tags-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('contextPanel.tags.filter')}
            aria-label={t('contextPanel.tags.filter')}
          />
          {query !== '' && (
            <button
              type="button"
              className="context-panel-tags-clear"
              onClick={() => setQuery('')}
              title={t('contextPanel.tags.clearFilter')}
              aria-label={t('contextPanel.tags.clearFilter')}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="context-panel-tags-toolbar" role="toolbar" aria-label={t('contextPanel.tags.toolbar')}>
          <button
            ref={sortButtonRef}
            type="button"
            className="context-panel-tags-dropdown context-panel-tags-dropdown--grow"
            onMouseDown={() => { openAtMousedownRef.current = menu?.kind ?? null }}
            onClick={() => openMenu('sort', sortButtonRef.current)}
            aria-haspopup="menu"
            aria-expanded={menu?.kind === 'sort'}
            aria-label={t('contextPanel.tags.sortBy')}
            title={t('contextPanel.tags.sortBy')}
          >
            <SortIcon size={14} aria-hidden="true" />
            <span className="context-panel-tags-dropdown-label">{t(`contextPanel.tags.sort.${sortOrder}`)}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          <button
            ref={viewButtonRef}
            type="button"
            className="context-panel-tags-dropdown"
            onMouseDown={() => { openAtMousedownRef.current = menu?.kind ?? null }}
            onClick={() => openMenu('view', viewButtonRef.current)}
            aria-haspopup="menu"
            aria-expanded={menu?.kind === 'view'}
            aria-label={t('contextPanel.tags.viewMode')}
            title={`${t('contextPanel.tags.viewMode')}: ${t(`contextPanel.tags.view.${viewMode}`)}`}
          >
            <ViewIcon size={14} aria-hidden="true" />
            <ChevronDown size={12} aria-hidden="true" />
          </button>
        </div>
      </div>
      {tagMenu !== null && (
        <ContextMenu
          x={tagMenu.x}
          y={tagMenu.y}
          items={tagMenuItems}
          onClose={() => setTagMenu(null)}
          onSelect={(id) => {
            const tag = tagMenu.tag
            setTagMenu(null)
            void (id === 'rename' ? promptRename(tag) : promptMove(tag))
          }}
        />
      )}
      {menu !== null && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.kind === 'sort' ? sortItems : viewItems}
          onClose={() => setMenu(null)}
          onSelect={(id) => {
            if (menu.kind === 'sort') setSortOrder(id as TagSortOrder)
            else setViewMode(id as TagViewMode)
            setMenu(null)
          }}
        />
      )}
      {tree.length === 0 ? (
        <p className="context-panel-tags-placeholder">{t('contextPanel.tags.noMatches')}</p>
      ) : (
        <ul className="context-panel-tags-list">
          {renderNodes(tree, 0)}
        </ul>
      )}
    </div>
  )
}
