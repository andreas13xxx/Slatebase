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

import { lazy, Suspense, useCallback, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { IApiClient } from '../../api'
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import { AdminAccountSettingsSection } from '../../account/AdminAccountSettingsSection'
import { AdminMailOAuthSection } from '../../account/AdminMailOAuthSection'
import { AdminCalendarOAuthSection } from '../../account/AdminCalendarOAuthSection'
import './ServerConfigSection.css'

const AdminConfigPage = lazy(() => import('../AdminConfigPage').then((m) => ({ default: m.AdminConfigPage })))

/** Identifier of a tab of the server configuration. */
export type ServerConfigSectionTab = 'general' | 'content' | 'signin' | 'mail' | 'mcp'

const TABS: ReadonlyArray<{ id: ServerConfigSectionTab; labelKey: TranslationKey }> = [
  { id: 'general', labelKey: 'admin.config.tabs.general' },
  { id: 'content', labelKey: 'admin.config.tabs.content' },
  { id: 'signin', labelKey: 'admin.config.tabs.signin' },
  { id: 'mail', labelKey: 'admin.config.tabs.mail' },
  { id: 'mcp', labelKey: 'admin.config.tabs.mcp' },
]

/** Props for {@link ServerConfigSection}. */
export interface ServerConfigSectionProps {
  /** API client used by the configuration panels. */
  apiClient: IApiClient
}

/** Tabbed server configuration for admins. */
export function ServerConfigSection({ apiClient }: ServerConfigSectionProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<ServerConfigSectionTab>('general')
  const baseId = useId()
  const tabRefs = useRef<Record<ServerConfigSectionTab, HTMLButtonElement | null>>({
    general: null, content: null, signin: null, mail: null, mcp: null,
  })

  // Arrow keys move between the tabs, as the ARIA tabs pattern expects.
  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') return
    e.preventDefault()
    const index = TABS.findIndex((tb) => tb.id === tab)
    const next =
      e.key === 'Home' ? 0
        : e.key === 'End' ? TABS.length - 1
          : (index + (e.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length
    const target = TABS[next]
    if (target === undefined) return
    setTab(target.id)
    tabRefs.current[target.id]?.focus()
  }, [tab])

  const formTab = tab === 'general' || tab === 'content' || tab === 'mcp' ? tab : null

  return (
    <div className="server-config">
      <div className="server-config-tabs" role="tablist" aria-label={t('admin.config.title')}>
        {TABS.map((tb) => (
          <button
            key={tb.id}
            ref={(node) => { tabRefs.current[tb.id] = node }}
            type="button"
            role="tab"
            id={`${baseId}-tab-${tb.id}`}
            aria-selected={tab === tb.id}
            aria-controls={`${baseId}-panel`}
            tabIndex={tab === tb.id ? 0 : -1}
            className="server-config-tab"
            onClick={() => setTab(tb.id)}
            onKeyDown={handleKeyDown}
          >
            {t(tb.labelKey)}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-tab-${tab}`}>
        {formTab !== null && (
          <Suspense fallback={<p role="status" aria-live="polite">{t('common.loading')}</p>}>
            <AdminConfigPage apiClient={apiClient} hideFeatureToggles tab={formTab} />
          </Suspense>
        )}
        {tab === 'signin' && <AdminAccountSettingsSection apiClient={apiClient} part="signin" />}
        {tab === 'mail' && (
          <>
            <AdminAccountSettingsSection apiClient={apiClient} part="mail" />
            <AdminMailOAuthSection apiClient={apiClient} />
            <AdminCalendarOAuthSection apiClient={apiClient} />
          </>
        )}
        {tab === 'mcp' && <AdminAccountSettingsSection apiClient={apiClient} part="oauth" />}
      </div>
    </div>
  )
}
