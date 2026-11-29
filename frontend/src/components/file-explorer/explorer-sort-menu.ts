import { EXPLORER_SORT_ORDERS, type ExplorerSortOrder } from '@slatebase/shared-contracts'
import type { useTranslation } from '../../i18n'
import { setExplorerSortOrder } from '../../state/explorerSortStore'
import { extractErrorMessage } from '../../utils/error'
import type { ContextMenuItem } from '../ContextMenu'
import { showToast } from '../ToastNotification'

type Translate = ReturnType<typeof useTranslation>['t']

/** Display names of the sort orders. */
export function getExplorerSortLabels(t: Translate): Record<ExplorerSortOrder, string> {
  return {
    alphabetical: t('commonUi.c_es_alphabetical'),
    alphabeticalReverse: t('commonUi.c_es_alphabeticalReverse'),
    byModifiedTime: t('commonUi.c_es_byModifiedTime'),
    byModifiedTimeReverse: t('commonUi.c_es_byModifiedTimeReverse'),
    byCreatedTime: t('commonUi.c_es_byCreatedTime'),
    byCreatedTimeReverse: t('commonUi.c_es_byCreatedTimeReverse'),
  }
}

/** Stores a new order in the vault; a refusal (typically: no write access) is shown as a toast. */
export function changeExplorerSortOrder(t: Translate, order: ExplorerSortOrder): void {
  setExplorerSortOrder(order).catch((err: unknown) => {
    showToast('error', extractErrorMessage(err, t('commonUi.c_es_failed')))
  })
}

/**
 * The entries of the "sort files" menu: one per order, the current one checked. `onSelect` is
 * called with the chosen order; it is not called for the order that is already active.
 */
export function buildExplorerSortMenuItems(
  labels: Record<ExplorerSortOrder, string>,
  current: ExplorerSortOrder,
  onSelect: (order: ExplorerSortOrder) => void,
): ContextMenuItem[] {
  return EXPLORER_SORT_ORDERS.map((order) => ({
    id: `explorer-sort-${order}`,
    label: labels[order],
    checked: order === current,
    run: () => { if (order !== current) onSelect(order) },
  }))
}
