/**
 * useBaseExport — copy and CSV export of what a BasesView shows: the rows after the quick search,
 * collapsed groups included, in the view's column order, whatever the view type (like Obsidian's
 * Results menu). Shared by the `bases:*` commands and the toolbar's Results panel.
 */

import { useCallback } from 'react'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'
import { matrixToTsv, matrixToCsv, csvFileName } from '../../state/activeBasesBridge'
import { viewToMatrix } from './base-export'
import { warnFailure } from '../../utils/reportFailure'
import { showToast } from '../ToastNotification'
import { translateNow } from '../../i18n'

export interface UseBaseExportArgs {
  doc: BaseDocument | null
  view: BaseView | undefined
  displayRows: BaseRow[]
  thisRow: BaseRow | undefined
  hostPath: string | undefined
  truncated: boolean
}

/** See the file comment. The `handle*` variants report the outcome as a toast (the commands do so themselves). */
export function useBaseExport({ doc, view, displayRows, thisRow, hostPath, truncated }: UseBaseExportArgs) {
  // Copy / export what the table shows. Shared by the `bases:*` commands (via the controller below)
  // and the toolbar's Results panel, so they cannot drift.
  // Copy and export take the rows the view shows (search applied, collapsed groups included) in
  // its column order, whatever the view type — like Obsidian's Results menu.
  const exportMatrix = useCallback((): string[][] | null => {
    if (!doc || !view) return null
    return viewToMatrix(doc, view, displayRows, thisRow)
  }, [doc, view, displayRows, thisRow])

  const copyTable = useCallback(async (): Promise<boolean> => {
    const matrix = exportMatrix()
    if (!matrix) return false
    try {
      await navigator.clipboard.writeText(matrixToTsv(matrix))
      return true
    } catch (err) {
      warnFailure('bases', err, 'the table could not be copied to the clipboard')
      return false
    }
  }, [exportMatrix])

  const exportCsv = useCallback((): boolean => {
    const matrix = exportMatrix()
    if (!matrix) return false
    // BOM first: spreadsheets otherwise guess the encoding and mangle umlauts.
    const blob = new Blob(['﻿', matrixToCsv(matrix)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = csvFileName(hostPath)
    // Attached while clicking, and revoked later: some browsers start the download asynchronously
    // and would otherwise read an already-revoked URL.
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
    // The file holds what the table shows. If the result was cut short, say so instead of
    // letting a success toast pass for a complete export.
    if (truncated) showToast('warning', translateNow('basesUi.tableTruncated'))
    return true
  }, [exportMatrix, hostPath, truncated])

  // The toolbar buttons report the outcome themselves (the commands do so in `core-commands-app.ts`).
  const handleCopyTable = useCallback(() => {
    void copyTable().then((ok) => {
      if (ok) showToast('success', translateNow('basesUi.tableCopied'))
      else showToast('error', translateNow('basesUi.tableCopyFailed'))
    })
  }, [copyTable])
  const handleExportCsv = useCallback(() => {
    if (exportCsv()) showToast('success', translateNow('basesUi.tableExported'))
    else showToast('error', translateNow('basesUi.tableExportFailed'))
  }, [exportCsv])

  return { copyTable, exportCsv, handleCopyTable, handleExportCsv }
}
