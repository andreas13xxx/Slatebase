/**
 * useExplorerSearchFilter — whether the file explorer shows its name filter input
 * (Obsidian 1.16 "Show search filter").
 *
 * A personal preference, stored per user and per vault via `vaultSettingsStore` (so it follows the
 * account across devices) and, like the other explorer toggles, reached through the explorer's own
 * controls rather than the settings panel. The filter text itself is not stored: it starts empty
 * every time.
 */
import { useCallback } from 'react'
import { useVaultSetting, updateVaultSettings, getVaultSettings } from '../state/vaultSettingsStore'

/** Non-React read of whether the active vault's explorer shows the filter input. */
export function getExplorerSearchFilterVisible(): boolean {
  return getVaultSettings().explorerSearchFilter
}

/** Shows or hides the explorer filter input for the active vault. */
export function setExplorerSearchFilterVisible(visible: boolean): void {
  updateVaultSettings({ explorerSearchFilter: visible })
}

/** Return value of the useExplorerSearchFilter hook. */
export interface UseExplorerSearchFilterReturn {
  /** Whether the filter input is shown for the active vault. */
  visible: boolean
  /** Shows or hides the filter input. */
  setVisible(visible: boolean): void
}

/** Explorer filter visibility for the active vault. */
export function useExplorerSearchFilter(): UseExplorerSearchFilterReturn {
  const visible = useVaultSetting('explorerSearchFilter')
  const setVisible = useCallback((next: boolean) => { setExplorerSearchFilterVisible(next) }, [])
  return { visible, setVisible }
}
