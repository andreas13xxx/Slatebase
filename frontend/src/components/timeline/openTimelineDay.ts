import type { Dispatch } from 'react'
import { translateNow } from '../../i18n'
import type { TabAction, TabEntry } from '../../state/tabState'
import { timelineTabPath } from './timelineTab'

/**
 * Opens (or activates) the timeline tab of a day. With `replace`, the tab the user is navigating away from is
 * closed, so stepping through days does not leave a tab behind for each one.
 */
export function openTimelineDay(
  tabDispatch: Dispatch<TabAction>,
  vaultId: string,
  date: string,
  options: { tabs?: readonly TabEntry[]; replace?: TabEntry } = {},
): void {
  const path = timelineTabPath(date)
  const tabId = `${vaultId}::${path}`
  if (options.tabs?.some((t) => t.id === tabId)) {
    tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId } })
  } else {
    tabDispatch({
      type: 'OPEN_TAB',
      payload: { vaultId, filePath: path, fileName: translateNow('timeline.viewTab', { date }) },
    })
    tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId, content: '', isBinary: false } })
  }
  if (options.replace && options.replace.id !== tabId) {
    tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: options.replace.id } })
  }
}
