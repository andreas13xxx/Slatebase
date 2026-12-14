/**
 * SettingsContent — Content area for the unified settings panel.
 * Renders the active embedded component based on current navigation state.
 * Manages focus on section change for accessibility (WCAG 2.1 AA).
 *
 * @module components/settings/SettingsContent
 */

import { translateNow } from '../../i18n'
import React, { useRef, useEffect, useSyncExternalStore, lazy, Suspense } from 'react'
import { subscribeSettingsReveal, getSettingsRevealRequest } from '../../state/settingsSearchTarget'
import { revealSettingText } from './revealSettingText'
import { useSettingsContext } from '../../state/settingsContext'
import { useAppContext } from '../../state'
import { useFeatureContext } from '../../state/featureContext'
import type { SettingsSection } from '../../state/settingsState'
import { SECTION_LABELS } from '../../state/settingsLabels'
import { SETTINGS_SECTIONS } from '../../state/settingsRegistry'
import { FeatureDisabledHint, SettingsEmbedContext } from './ui'
import './SettingsContent.css'
import { ChangePasswordPage } from '../ChangePasswordPage'
import { AccountDeletionSection } from './AccountDeletionSection'
import { SecuritySection } from '../../account/SecuritySection'
import { ServerConfigSection } from './ServerConfigSection'
import { FeatureTogglesSection } from './FeatureTogglesSection'
import { ServerRestartSection } from './ServerRestartSection'
import { VaultConfigSection } from './VaultConfigSection'
import { CssSnippetsSection } from './CssSnippetsSection'
import { ThemesSection } from './ThemesSection'
import { VaultAppearanceSettings } from './VaultAppearanceSettings'
import { CompanionSection } from './CompanionSection'
import { GitSyncSection } from './GitSyncSection'
import { TimelineSection } from './TimelineSection'
import { OwnTracksSection } from './OwnTracksSection'
import { MailImportSection } from './MailImportSection'
import { CalendarSection } from './CalendarSection'
import { KeychainSection } from './KeychainSection'
import { EditorFilesSection } from './EditorFilesSection'
import { PagePreviewSection } from './PagePreviewSection'
import { PublicSharesSection } from '../../public-share/PublicSharesSection'
import { KeybindingsSection } from './KeybindingsSection'
import { AppearanceSection } from './AppearanceSection'
import { WelcomeVaultSection } from './WelcomeVaultSection'
import { PageLoadingFallback } from '../PageLoadingFallback'

// Same standalone pages App.tsx lazy-loads for its settings tabs — this panel
// is the *other* place they're reachable from (AGENTS.md: "App.tsx's
// standalone page routes are a separate path"), so both import sites need
// React.lazy or Rollup keeps the module in the eagerly-loaded chunk anyway.
const ProfilePage = lazy(() => import('../ProfilePage').then((m) => ({ default: m.ProfilePage })))
const SessionsPage = lazy(() => import('../SessionsPage').then((m) => ({ default: m.SessionsPage })))
const McpTokensPage = lazy(() => import('../McpTokensPage').then((m) => ({ default: m.McpTokensPage })))
const PluginManagementPage = lazy(() => import('../PluginManagementPage').then((m) => ({ default: m.PluginManagementPage })))
const AdminUsersPage = lazy(() => import('../AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })))
const AdminVaultsPage = lazy(() => import('../AdminVaultsPage').then((m) => ({ default: m.AdminVaultsPage })))
const MyVaultsPage = lazy(() => import('../MyVaultsPage').then((m) => ({ default: m.MyVaultsPage })))

/**
 * Content component that renders the active settings section.
 * Reads navigation state from SettingsContext, the API client from AppContext,
 * and the active vault from AppContext.
 * Focuses the section heading on navigation changes for screen reader accessibility.
 */
export function SettingsContent() {
  const { state } = useSettingsContext()
  const { apiClient, state: appState } = useAppContext()
  const { isEnabled } = useFeatureContext()
  const headingRef = useRef<HTMLHeadingElement>(null)

  // Focus heading on section change for accessibility
  useEffect(() => {
    headingRef.current?.focus()
  }, [state.section])

  // A search hit asks to scroll to and highlight a setting; the section may still be loading, so the
  // lookup waits for it (see revealSettingText).
  const revealRequest = useSyncExternalStore(subscribeSettingsReveal, getSettingsRevealRequest)
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = contentRef.current
    if (!root || revealRequest === null || revealRequest.section !== state.section) return
    if (revealRequest.pluginId !== undefined) return // lives in a plugin's own dialog (PluginManagementPage)
    return revealSettingText(root, revealRequest.text)
  }, [revealRequest, state.section])

  const label = SECTION_LABELS[state.section]

  return (
    <SettingsEmbedContext.Provider value={true}>
      <div ref={contentRef} className="settings-content">
        <h2 ref={headingRef} tabIndex={-1} className="settings-content-heading">
          {label}
        </h2>
        <Suspense fallback={<PageLoadingFallback />}>
          {renderSection(state.section, appState.selectedVaultId, apiClient, isEnabled)}
        </Suspense>
      </div>
    </SettingsEmbedContext.Provider>
  )
}

/**
 * Renders the appropriate component for the given section.
 * For vault-specific sections, shows a fallback message if no vault is selected.
 * For sections gated behind a backend feature toggle (see `feature` on
 * ISettingsSectionDef), shows FeatureDisabledHint instead when it's off —
 * derived from the registry rather than a second per-case check, so a newly
 * feature-gated section can't drift out of sync with the registry (see the
 * same reasoning in settingsPersistence.ts's isValidSectionForCategory).
 */
function renderSection(
  section: SettingsSection,
  selectedVaultId: string | null,
  apiClient: import('../../api').IApiClient | null,
  isEnabled: (featureName: string) => boolean,
): React.JSX.Element | null {
  if (apiClient === null) {
    return <p className="settings-content-error">{translateNow('settingsUi.apiUnavailable')}</p>
  }

  const sectionDef = SETTINGS_SECTIONS.find((def) => def.id === section)
  if (sectionDef?.feature !== undefined && !isEnabled(sectionDef.feature)) {
    return <FeatureDisabledHint featureName={SECTION_LABELS[section]} />
  }

  switch (section) {
    case 'profile':
      return <ProfilePage apiClient={apiClient} mode="profile-only" />
    case 'password':
      return <ChangePasswordPage apiClient={apiClient} embedded />
    case 'security':
      return <SecuritySection apiClient={apiClient} />
    case 'sessions':
      return <SessionsPage apiClient={apiClient} />
    case 'mcp-tokens':
      return <McpTokensPage apiClient={apiClient} />
    case 'public-shares':
      return <PublicSharesSection apiClient={apiClient} />
    case 'delete-account':
      return <AccountDeletionSection apiClient={apiClient} />
    case 'keybindings':
      return <KeybindingsSection />
    case 'appearance':
      return <AppearanceSection />
    case 'my-vaults':
      return (
        <>
          <MyVaultsPage apiClient={apiClient} />
          <WelcomeVaultSection apiClient={apiClient} />
        </>
      )
    case 'plugins':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <PluginManagementPage apiClient={apiClient} vaultId={selectedVaultId} />
    case 'vault-config':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <VaultConfigSection apiClient={apiClient} vaultId={selectedVaultId} />
    case 'editor-files':
      return <EditorFilesSection />
    case 'page-preview':
      return <PagePreviewSection />
    case 'keychain':
      return <KeychainSection />
    case 'vault-appearance':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <VaultAppearanceSettings />
    case 'themes':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <ThemesSection />
    case 'css-snippets':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <CssSnippetsSection />
    case 'companion':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <CompanionSection />
    case 'git-sync':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <GitSyncSection />
    case 'mail-import':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <MailImportSection />
    case 'calendar':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <CalendarSection />
    case 'timeline':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <TimelineSection />
    case 'owntracks':
      if (selectedVaultId === null) {
        return <p className="settings-content-no-vault">{translateNow('settingsUi.noVault')}</p>
      }
      return <OwnTracksSection />
    case 'server-config':
      return <ServerConfigSection apiClient={apiClient} />
    case 'user-management':
      return <AdminUsersPage apiClient={apiClient} />
    case 'vault-management':
      return <AdminVaultsPage apiClient={apiClient} />
    case 'feature-toggles':
      return <FeatureTogglesSection apiClient={apiClient} />
    case 'server-restart':
      return <ServerRestartSection apiClient={apiClient} />
  }
}
