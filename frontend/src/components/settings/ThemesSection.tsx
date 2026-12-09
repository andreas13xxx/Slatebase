/**
 * ThemesSection — Settings section for the vault's Obsidian themes.
 * Lives under the Vault category: themes are vault content (`.obsidian/themes/`) and the
 * selection applies to everyone who opens the vault.
 *
 * Tabs: "Installiert" (the vault's themes), "Entdecken" (the community catalog) and "Importieren" (upload a
 * theme.css). "Entdecken" exists only while the server's `obsidian-theme-store` feature is on, because it is the
 * one part of themes that makes the server contact GitHub.
 *
 * @module components/settings/ThemesSection
 */
import { useTranslation } from '../../i18n'
import { useMemo } from 'react'
import { useAppContext } from '../../state'
import { useFeatureContext } from '../../state/featureContext'
import { ThemeImport } from './ThemeImport'
import { ThemeManager } from './ThemeManager'
import { ThemeStoreBrowser } from './ThemeStoreBrowser'
import { SettingSection, SettingTabs, type SettingTab } from './ui'

/** Wraps ThemeManager (and, with the store feature on, the catalog browser) with the section title/description. */
export function ThemesSection() {
  const { t } = useTranslation()
  const { isEnabled } = useFeatureContext()
  const { state } = useAppContext()
  const storeEnabled = isEnabled('obsidian-theme-store')
  const vaultKey = state.selectedVaultId ?? ''
  // The tabs are clearly separate topics (own themes / catalog / upload), so tabs fit better than folding cards.
  // A tab the feature switch removes while it is open falls back to the first one inside SettingTabs.
  const tabs = useMemo<SettingTab[]>(() => [
    { id: 'installed', label: t('settingsUi.tabInstalled'), content: <ThemeManager /> },
    ...(storeEnabled ? [{ id: 'discover', label: t('settingsUi.tabDiscover'), content: <ThemeStoreBrowser key={vaultKey} /> }] : []),
    { id: 'import', label: t('settingsUi.tabImport'), content: <ThemeImport key={vaultKey} /> },
  ], [t, storeEnabled, vaultKey])

  return (
    <SettingSection title={t('settingsUi.themes')} description={t('settingsUi.themesDesc')}>
      <SettingTabs tabs={tabs} label={t('settingsUi.themes')} />
    </SettingSection>
  )
}
