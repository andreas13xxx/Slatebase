import { useMemo, useState } from 'react'
import { ChevronRight, ChevronDown, Folder, FileText, Search } from 'lucide-react'
import type { DirectoryTree } from '../types'
import { useTranslation } from '../i18n'
import { useFocusTrap } from '../hooks/useFocusTrap'
import { foldForSearch, foldQuery } from '../utils/searchFold'
import './MoveTargetDialog.css'

export interface MergeTargetDialogProps {
  /** Display name of the note that is merged away. */
  itemName: string
  /** Path of that note; shown but not selectable. */
  sourcePath: string
  /** The vault's file tree. */
  tree: DirectoryTree
  /** Called with the chosen note path. */
  onSelect: (filePath: string) => void
  onClose: () => void
}

interface Row {
  node: DirectoryTree
  depth: number
}

function isNote(node: DirectoryTree): boolean {
  return node.type === 'file' && node.name.toLowerCase().endsWith('.md')
}

/** Collects every note below `node`, in tree order. */
function collectNotes(node: DirectoryTree, out: DirectoryTree[]): DirectoryTree[] {
  for (const child of node.children ?? []) {
    if (child.type === 'directory') collectNotes(child, out)
    else if (isNote(child)) out.push(child)
  }
  return out
}

/**
 * Note picker for "Merge note with…": shows the vault tree, folders fold open,
 * and one click on a note chooses it. A search box flattens the tree to hits.
 */
export function MergeTargetDialog({ itemName, sourcePath, tree, onSelect, onClose }: MergeTargetDialogProps) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Set<string>>(() => {
    // Open the folders on the way to the note, so the user starts near it.
    const parts = sourcePath.split('/').slice(0, -1)
    return new Set(parts.map((_, i) => parts.slice(0, i + 1).join('/')))
  })
  const containerRef = useFocusTrap<HTMLDivElement>({ isActive: true, onEscape: onClose, returnFocusOnDeactivate: true })

  const rows = useMemo<Row[]>(() => {
    const q = foldQuery(query.trim())
    if (q !== '') {
      return collectNotes(tree, [])
        .filter((n) => foldForSearch(n.path).text.includes(q))
        .map((node) => ({ node, depth: 0 }))
    }
    const out: Row[] = []
    const walk = (node: DirectoryTree, depth: number) => {
      const children = [...(node.children ?? [])].sort((a, b) =>
        a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'directory' ? -1 : 1)
      for (const child of children) {
        if (child.type === 'directory') {
          out.push({ node: child, depth })
          if (open.has(child.path)) walk(child, depth + 1)
        } else if (isNote(child)) {
          out.push({ node: child, depth })
        }
      }
    }
    walk(tree, 0)
    return out
  }, [tree, query, open])

  function toggle(path: string) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  return (
    <div
      className="move-target-overlay"
      role="presentation"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div ref={containerRef} className="move-target-dialog" role="dialog" aria-modal="true" aria-label={t('mergeDialog.title', { name: itemName })}>
        <div className="move-target-title">{t('mergeDialog.title', { name: itemName })}</div>
        <div className="move-target-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="text"
            className="move-target-input"
            placeholder={t('mergeDialog.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <ul className="move-target-list" aria-label={t('mergeDialog.listLabel')}>
          {rows.length === 0 && <li className="move-target-empty">{t('mergeDialog.noNotes')}</li>}
          {rows.map(({ node, depth }) => {
            const isDir = node.type === 'directory'
            const isSource = node.path === sourcePath
            return (
              <li key={node.path}>
                <button
                  type="button"
                  className="move-target-item"
                  style={{ paddingLeft: 12 + depth * 14 }}
                  disabled={isSource}
                  aria-expanded={isDir ? open.has(node.path) : undefined}
                  onClick={() => (isDir ? toggle(node.path) : onSelect(node.path))}
                >
                  {isDir
                    ? (open.has(node.path) ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />)
                    : null}
                  {isDir ? <Folder size={14} aria-hidden="true" /> : <FileText size={14} aria-hidden="true" />}
                  <span className="move-target-item-name">{node.name}</span>
                  {!isDir && query.trim() !== '' && node.path.includes('/') && (
                    <span className="move-target-item-note">{node.path.slice(0, node.path.lastIndexOf('/'))}</span>
                  )}
                  {isSource && <span className="move-target-item-note">{t('mergeDialog.thisNote')}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
