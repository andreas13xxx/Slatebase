import type { MailboxTreeNode } from '../../api'

/** First selectable folder to open by default: INBOX when present, else the first selectable one. */
export function pickDefaultFolder(nodes: MailboxTreeNode[]): string | null {
  const flat: MailboxTreeNode[] = []
  const walk = (list: MailboxTreeNode[]): void => {
    for (const n of list) {
      flat.push(n)
      walk(n.children)
    }
  }
  walk(nodes)
  const selectable = flat.filter((n) => n.selectable)
  return selectable.find((n) => n.path.toUpperCase() === 'INBOX')?.path ?? selectable[0]?.path ?? null
}
