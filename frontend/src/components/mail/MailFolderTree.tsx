/** MailFolderTree — the folder column of the mail view. */

import { useState } from 'react'
import { ChevronDown, ChevronRight, Folder, FolderOpen } from 'lucide-react'
import type { MailboxTreeNode } from '../../api'
import { useTranslation } from '../../i18n'

export interface MailFolderTreeProps {
  nodes: MailboxTreeNode[]
  selectedPath: string | null
  onSelect: (path: string) => void
}

interface FolderNodesProps extends MailFolderTreeProps {
  depth: number
  collapsed: ReadonlySet<string>
  onToggle: (path: string) => void
}

/** True when the node or any descendant is the selected folder. */
function containsPath(node: MailboxTreeNode, path: string | null): boolean {
  if (path === null) return false
  return node.path === path || node.children.some((child) => containsPath(child, path))
}

function FolderNodes({ nodes, selectedPath, onSelect, depth, collapsed, onToggle }: FolderNodesProps) {
  const { t } = useTranslation()
  return (
    <ul className="mail-folders__list" role="list">
      {nodes.map((node) => {
        const selected = node.path === selectedPath
        const hasChildren = node.children.length > 0
        // A branch holding the open folder never stays hidden.
        const expanded = !hasChildren || !collapsed.has(node.path) || containsPath(node, selectedPath)
        const indent = 8 + depth * 14
        return (
          <li key={node.path} className="mail-folders__item">
            <div className="mail-folders__row">
              {hasChildren ? (
                <button
                  type="button"
                  className="mail-folders__toggle"
                  style={{ marginInlineStart: indent }}
                  aria-expanded={expanded}
                  aria-label={t(expanded ? 'mailView.collapseFolder' : 'mailView.expandFolder', { name: node.name })}
                  onClick={() => onToggle(node.path)}
                >
                  {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                </button>
              ) : (
                <span className="mail-folders__toggle mail-folders__toggle--empty" style={{ marginInlineStart: indent }} />
              )}
              {node.selectable ? (
                <button
                  type="button"
                  className="mail-folders__btn"
                  data-selected={selected || undefined}
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => onSelect(node.path)}
                  title={node.path}
                >
                  {selected ? <FolderOpen size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
                  <span className="mail-folders__name">{node.name}</span>
                </button>
              ) : (
                <span className="mail-folders__label">
                  <Folder size={14} aria-hidden="true" />
                  <span className="mail-folders__name">{node.name}</span>
                </span>
              )}
            </div>
            {hasChildren && expanded && (
              <FolderNodes
                nodes={node.children}
                selectedPath={selectedPath}
                onSelect={onSelect}
                depth={depth + 1}
                collapsed={collapsed}
                onToggle={onToggle}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function MailFolderTree(props: MailFolderTreeProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const onToggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  return <FolderNodes {...props} depth={0} collapsed={collapsed} onToggle={onToggle} />
}
