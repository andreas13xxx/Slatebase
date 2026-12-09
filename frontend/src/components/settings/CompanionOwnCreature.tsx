/**
 * CompanionOwnCreature — use a drawing from the vault as the creature.
 *
 * The drawing is the file `.obsidian/companion/<id>/creature.svg`. It is
 * checked when loaded (size, no script, no outside links) and shown only as an
 * image. The form loads it first and switches only when the check passes.
 *
 * @module components/settings/CompanionOwnCreature
 */
import { useContext, useState } from 'react'
import { useTranslation } from '../../i18n'
import { useCompanionSettings } from '../../hooks/useCompanionSettings'
import { AppContext } from '../../state'
import {
  customCreaturePath,
  customCreatureValue,
  forgetCustomCreature,
  isCustomCreatureId,
  loadCustomCreature,
} from '../../companion/customCreature'
import { SettingSection, SettingRow, Button } from './ui'

/** Section "Own creature from the vault". */
export function CompanionOwnCreature() {
  const { t } = useTranslation()
  const { settings, update } = useCompanionSettings()
  const app = useContext(AppContext)
  const [id, setId] = useState('')
  const [status, setStatus] = useState<'idle' | 'loading' | 'rejected'>('idle')
  const off = !settings.enabled
  const vaultId = app?.state.selectedVaultId ?? null
  const apiClient = app?.apiClient ?? null
  const valid = isCustomCreatureId(id)

  const use = () => {
    if (!valid || vaultId === null || apiClient === null) return
    setStatus('loading')
    forgetCustomCreature(vaultId, id)
    void loadCustomCreature(apiClient, vaultId, id).then((src) => {
      if (src === null) {
        setStatus('rejected')
        return
      }
      setStatus('idle')
      update({ creature: customCreatureValue(id) })
    })
  }

  return (
    <SettingSection title={t('companion.settings.ownTitle')} collapsible defaultOpen={false} description={t('companion.settings.ownIntro', { path: customCreaturePath('<id>') })}>
      <SettingRow label={t('companion.settings.ownId')} htmlFor="companion-own-id" hint={t('companion.settings.ownIdHint')}>
        <input
          id="companion-own-id"
          type="text"
          className="st-input"
          value={id}
          maxLength={32}
          disabled={off || vaultId === null}
          onChange={(e) => { setId(e.target.value.toLowerCase()); setStatus('idle') }}
          onKeyDown={(e) => { if (e.key === 'Enter') use() }}
        />
        <Button type="button" size="sm" disabled={off || !valid || status === 'loading' || vaultId === null} onClick={use}>
          {t('companion.settings.ownUse')}
        </Button>
      </SettingRow>
      {status === 'rejected' && <p role="alert" className="st-message st-message--error">{t('companion.settings.ownRejected')}</p>}
    </SettingSection>
  )
}
