/** MailFolderTree — the folder column of the mail view. */

import { Folder, FolderOpen } from 'lucide-react'
import type { MailboxTreeNode } from '../../api'

export interface MailFolderTreeProps {
  nodes: MailboxTreeNode[]
  selectedPath: string | null
  onSelect: (path: string) => void
}

function FolderNodes({ nodes, selectedPath, onSelect, depth }: MailFolderTreeProps & { depth: number }) {
  return (
    <ul className="mail-folders__list" role="list">
      {nodes.map((node) => {
        const selected = node.path === selectedPath
        return (
          <li key={node.path} className="mail-folders__item">
            {node.selectable ? (
              <button
                type="button"
                className="mail-folders__btn"
                data-selected={selected || undefined}
                aria-current={selected ? 'true' : undefined}
                style={{ paddingInlineStart: 8 + depth * 14 }}
                onClick={() => onSelect(node.path)}
                title={node.path}
              >
                {selected ? <FolderOpen size={14} aria-hidden="true" /> : <Folder size={14} aria-hidden="true" />}
                <span className="mail-folders__name">{node.name}</span>
              </button>
            ) : (
              <span className="mail-folders__label" style={{ paddingInlineStart: 8 + depth * 14 }}>
                <Folder size={14} aria-hidden="true" />
                <span className="mail-folders__name">{node.name}</span>
              </span>
            )}
            {node.children.length > 0 && (
              <FolderNodes nodes={node.children} selectedPath={selectedPath} onSelect={onSelect} depth={depth + 1} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function MailFolderTree(props: MailFolderTreeProps) {
  return <FolderNodes {...props} depth={0} />
}
