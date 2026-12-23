import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAppContext } from '../state'
import { registerDialogHost, type DialogRequest } from '../state/dialogBridge'
import { useTranslation } from '../i18n'
import { getValidDropTargets } from '../utils/pathUtils'
import { ConfirmModal } from './ConfirmModal'
import { PromptModal } from './PromptModal'
import { MoveTargetDialog } from './MoveTargetDialog'
import { MergeTargetDialog } from './MergeTargetDialog'
import { ChoiceModal } from './ChoiceModal'

/**
 * Renders the dialogs requested through `state/dialogBridge.ts` (prompt,
 * confirm, folder and note pickers), one at a time in request order.
 * Mount once, inside the app state provider.
 */
export function DialogHost() {
  const { t } = useTranslation()
  const { state } = useAppContext()
  const [queue, setQueue] = useState<DialogRequest[]>([])

  useEffect(() => registerDialogHost((request) => setQueue((q) => [...q, request])), [])

  const current = queue[0]
  const tree = current && (current.kind === 'folder' || current.kind === 'note')
    ? state.vaultTrees[current.options.vaultId]
    : undefined
  const folders = useMemo(
    () => (current?.kind === 'folder' && tree ? [...getValidDropTargets(tree, current.options.itemPath)] : []),
    [current, tree],
  )

  /** Answers the open request and moves on to the next one. */
  const finish = useCallback(<T,>(answer: T, resolve: (v: T) => void) => {
    setQueue((q) => q.slice(1))
    resolve(answer)
  }, [])

  // A picker whose vault tree is not loaded cannot show anything: answer "cancelled" instead of hanging.
  useEffect(() => {
    if (!current) return
    if ((current.kind === 'folder' || current.kind === 'note') && !tree) queueMicrotask(() => finish(null, current.resolve))
  }, [current, tree, finish])

  if (!current) return null

  switch (current.kind) {
    case 'prompt':
      return (
        <PromptModal
          title={current.options.title}
          label={current.options.label}
          defaultValue={current.options.defaultValue}
          confirmLabel={current.options.confirmLabel}
          onSubmit={(v) => finish(v, current.resolve)}
          onCancel={() => finish(null, current.resolve)}
        />
      )
    case 'confirm':
      return (
        <ConfirmModal
          open
          title={current.options.title ?? t('common.confirm')}
          message={current.options.message}
          confirmLabel={current.options.confirmLabel}
          variant={current.options.variant ?? 'danger'}
          onConfirm={() => finish(true, current.resolve)}
          onCancel={() => finish(false, current.resolve)}
        />
      )
    case 'choice':
      return (
        <ChoiceModal
          title={current.options.title}
          message={current.options.message}
          choices={current.options.choices}
          onChoose={(value) => finish(value, current.resolve)}
          onCancel={() => finish(null, current.resolve)}
        />
      )
    case 'folder': {
      if (!tree) return null
      const { itemName, itemPath, vaultId } = current.options
      return (
        <MoveTargetDialog
          itemName={itemName}
          vaultName={state.vaults.find((v) => v.id === vaultId)?.name ?? ''}
          folders={folders}
          currentFolder={itemPath.includes('/') ? itemPath.slice(0, itemPath.lastIndexOf('/')) : ''}
          onSelect={(folder) => finish(folder, current.resolve)}
          onClose={() => finish(null, current.resolve)}
        />
      )
    }
    case 'note': {
      if (!tree) return null
      return (
        <MergeTargetDialog
          itemName={current.options.itemName}
          sourcePath={current.options.itemPath}
          tree={tree}
          onSelect={(path) => finish(path, current.resolve)}
          onClose={() => finish(null, current.resolve)}
        />
      )
    }
  }
}
