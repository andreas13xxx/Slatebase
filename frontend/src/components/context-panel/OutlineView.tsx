/**
 * OutlineView component for the Context Panel.
 *
 * Displays the heading hierarchy of the active document as a navigable
 * nested list. Headings are indented by 12px per level, the active heading
 * is highlighted, and clicking a heading triggers smooth scrolling to it.
 */

import { useMemo, useState } from 'react'
import { translateNow } from '../../i18n'
import { ChevronDown, ChevronRight, Copy, Link2 } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { OutlineHeading } from '../../state/documentPanelData'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { useLongPress } from '../../hooks/useLongPress'
import { hoverPreviewProps } from '../hoverPreviewTrigger'
import { foldForSearch, foldQuery } from '../../utils/searchFold'
import './OutlineView.css'
import { clipboardFailure } from '../../utils/reportFailure'

// ─── Props ───────────────────────────────────────────────────────────────────

export interface OutlineViewProps {
  /** Parsed headings from the active document */
  headings: OutlineHeading[]
  /** Anchor of the currently visible (topmost) heading, or null */
  activeAnchor: string | null
  /** Callback when a heading is clicked — parent handles scrolling */
  onHeadingClick: (anchor: string) => void
  /** Double click: jump to the heading in the note (editor or reading view) */
  onHeadingJump?: (index: number, anchor: string) => void
  /** A heading was folded/unfolded in the list — the note folds the same section */
  onHeadingFoldToggle?: (index: number, collapsed: boolean, anchor: string) => void
  /** Whether a document is currently open */
  hasDocument?: boolean
  /** Vault path of the open note; with it, hovering a heading previews that section. */
  documentPath?: string | null
}

// ─── Component ───────────────────────────────────────────────────────────────

export function OutlineView({ headings, activeAnchor, onHeadingClick, onHeadingJump, onHeadingFoldToggle, hasDocument = true, documentPath = null }: OutlineViewProps) {
  const { t } = useTranslation()
  const longPress = useLongPress()
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; heading: OutlineHeading } | null>(null)

  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())

  const searching = query.trim() !== ''

  /** Headings still shown: matches while searching, otherwise all but those under a folded one. */
  const visible = useMemo(() => {
    const needle = foldQuery(query.trim())
    const entries: Array<{ heading: OutlineHeading; index: number; hasChildren: boolean }> = []
    let hiddenBelowLevel: number | null = null
    headings.forEach((heading, index) => {
      const next = headings[index + 1]
      const hasChildren = next !== undefined && next.level > heading.level
      if (needle !== '') {
        if (foldForSearch(heading.text).text.includes(needle)) entries.push({ heading, index, hasChildren: false })
        return
      }
      if (hiddenBelowLevel !== null) {
        if (heading.level > hiddenBelowLevel) return
        hiddenBelowLevel = null
      }
      entries.push({ heading, index, hasChildren })
      if (hasChildren && collapsed.has(heading.anchor)) hiddenBelowLevel = heading.level
    })
    return entries
  }, [headings, query, collapsed])

  function toggleCollapsed(index: number, anchor: string) {
    const willCollapse = !collapsed.has(anchor)
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (willCollapse) next.add(anchor)
      else next.delete(anchor)
      return next
    })
    onHeadingFoldToggle?.(index, willCollapse, anchor)
  }

  /**
   * A heading isn't a `TAbstractFile` — there's no `file-menu`/plugin hook for
   * it in real Obsidian either — so this stays a small, local menu rather
   * than going through the plugin-menu-bridge used by file-backed surfaces.
   */
  function buildHeadingMenuItems(heading: OutlineHeading): ContextMenuItem[] {
    return [
      { id: 'copy-text', label: translateNow('commonUi.c_ov_copyHeading'), icon: <Copy size={14} />, run: () => { void navigator.clipboard.writeText(heading.text).catch(clipboardFailure) } },
      { id: 'copy-link', label: translateNow('commonUi.c_ov_copyHeadingLink'), icon: <Link2 size={14} />, run: () => { void navigator.clipboard.writeText(`#${heading.anchor}`).catch(clipboardFailure) } },
    ]
  }

  // No document open
  if (!hasDocument) {
    return (
      <div className="outline-view outline-view--empty">
        <p className="outline-view__placeholder">
          {t('contextPanel.noDocument')}
        </p>
      </div>
    )
  }

  // Document open but no headings found
  if (headings.length === 0) {
    return (
      <div className="outline-view outline-view--empty">
        <p className="outline-view__placeholder">
          {t('contextPanel.noHeadings')}
        </p>
      </div>
    )
  }

  return (
    <nav className="outline-view" aria-label={t('contextPanel.outlineAriaLabel')}>
      <input
        type="search"
        className="outline-view__search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('contextPanel.outlineSearch')}
        aria-label={t('contextPanel.outlineSearch')}
      />
      {visible.length === 0 && (
        <p className="outline-view__placeholder">{t('contextPanel.outlineNoMatches')}</p>
      )}
      <ul className="outline-view__list">
        {visible.map(({ heading, index, hasChildren }) => {
          const isActive = heading.anchor === activeAnchor
          const indentation = searching ? 0 : (heading.level - 1) * 12
          const isCollapsed = collapsed.has(heading.anchor)

          return (
            <li
              key={`${heading.anchor}-${index}`}
              className={`outline-view__item${isActive ? ' outline-view__item--active' : ''}`}
              style={{ paddingLeft: `${indentation}px` }}
            >
              {!searching && (hasChildren ? (
                <button
                  type="button"
                  className="outline-view__toggle"
                  onClick={() => toggleCollapsed(index, heading.anchor)}
                  aria-expanded={!isCollapsed}
                  aria-label={isCollapsed ? t('contextPanel.outlineExpand', { heading: heading.text }) : t('contextPanel.outlineCollapse', { heading: heading.text })}
                >
                  {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                </button>
              ) : (
                <span className="outline-view__toggle-spacer" aria-hidden="true" />
              ))}
              <button
                className="outline-view__button"
                onClick={() => onHeadingClick(heading.anchor)}
                onDoubleClick={() => onHeadingJump?.(index, heading.anchor)}
                onContextMenu={(e) => { e.preventDefault(); setContextMenu({ x: e.clientX, y: e.clientY, heading }) }}
                {...longPress}
                {...hoverPreviewProps('outline', documentPath, heading.text)}
                title={heading.text}
                aria-current={isActive ? 'location' : undefined}
              >
                {heading.text}
              </button>
            </li>
          )
        })}
      </ul>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={buildHeadingMenuItems(contextMenu.heading)}
          onClose={() => setContextMenu(null)}
          onSelect={() => setContextMenu(null)}
        />
      )}
    </nav>
  )
}
