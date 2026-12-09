/**
 * ServerConfigSection — Settings section "Server configuration", split into tabs
 * so the many settings do not pile up on one page.
 *
 * The tabs General, Content and MCP share one form (AdminConfigPage) that stays
 * mounted while those tabs change, so unsaved edits survive a tab switch. Sign-in,
 * Mail and the MCP OAuth address are separate panels with their own save button.
 *
 * @module components/settings/ServerConfigSection
 */

import { lazy, Suspense, type ReactNode } from 'react'
import type { IApiClient } from '../../api'
import { useTranslation } from '../../i18n'
import { AdminAccountSettingsSection } from '../../account/AdminAccountSettingsSection'
import { SettingTabs } from './ui'
import type { ServerConfigTab } from '../AdminConfigPage'

const AdminConfigPage = lazy(() => import('../AdminConfigPage').then((m) => ({ default: m.AdminConfigPage })))

/** Props for {@link ServerConfigSection}. */
export interface ServerConfigSectionProps {
  /** API client used by the configuration panels. */
  apiClient: IApiClient
}

/** Tabbed server configuration for admins. */
export function ServerConfigSection({ apiClient }: ServerConfigSectionProps) {
  const { t } = useTranslation()

  // The three form tabs render a fragment of the same shape (form first, optional extra second), so React keeps
  // the form - and its unsaved edits - mounted while switching between them.
  const form = (tab: ServerConfigTab, extra?: ReactNode) => (
    <>
      <Suspense fallback={<p role="status" aria-live="polite">{t('common.loading')}</p>}>
        <AdminConfigPage apiClient={apiClient} hideFeatureToggles tab={tab} />
      </Suspense>
      {extra ?? null}
    </>
  )

  return (
    <SettingTabs
      label={t('admin.config.title')}
      tabs={[
        { id: 'general', label: t('admin.config.tabs.general'), content: form('general') },
        { id: 'content', label: t('admin.config.tabs.content'), content: form('content') },
        { id: 'signin', label: t('admin.config.tabs.signin'), content: <AdminAccountSettingsSection apiClient={apiClient} part="signin" /> },
        { id: 'mail', label: t('admin.config.tabs.mail'), content: <AdminAccountSettingsSection apiClient={apiClient} part="mail" /> },
        {
          id: 'mcp',
          label: t('admin.config.tabs.mcp'),
          content: form('mcp', <AdminAccountSettingsSection apiClient={apiClient} part="oauth" />),
        },
      ]}
    />
  )
}
