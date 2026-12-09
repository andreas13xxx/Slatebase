/**
 * CompanionExtras — the optional companion features in the settings:
 * focus sessions, task reminder, note of the day, sounds, care with badges,
 * and further creatures. Every control saves at once.
 *
 * @module components/settings/CompanionExtras
 */
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import { useCompanionSettings } from '../../hooks/useCompanionSettings'
import { BADGE_IDS, badgeKey } from '../../companion/badges'
import { COMPANION_CREATURES, MAX_EXTRA_CREATURES, type BuiltinCreature } from '../../companion/defaults'
import { SettingSection, SettingRow } from './ui'
import { DraftInput } from './CompanionDraftInput'

const CREATURE_LABELS: Record<BuiltinCreature, TranslationKey> = {
  cat: 'companion.settings.creatureCat',
  ghost: 'companion.settings.creatureGhost',
  dog: 'companion.settings.creatureDog',
  owl: 'companion.settings.creatureOwl',
  axolotl: 'companion.settings.creatureAxolotl',
}

function toInt(raw: string): number | undefined {
  const n = Number(raw)
  return raw.trim() !== '' && Number.isInteger(n) ? n : undefined
}

/** Settings of the optional companion features. */
export function CompanionExtras() {
  const { t } = useTranslation()
  const { settings, update } = useCompanionSettings()
  const off = !settings.enabled
  const { progress } = settings

  const toggleExtra = (id: string, on: boolean) => {
    const rest = settings.extraCreatures.filter((c) => c !== id)
    update({ extraCreatures: on ? [...rest, id].slice(0, MAX_EXTRA_CREATURES) : rest })
  }

  return (
    <>
      <SettingSection title={t('companion.settings.focusTitle')} collapsible defaultOpen={false} description={t('companion.settings.focusIntro')}>
        <SettingRow label={t('companion.settings.focusWork')} htmlFor="companion-focus-work">
          <DraftInput
            id="companion-focus-work"
            type="number"
            min={5}
            max={120}
            value={String(settings.focus.workMinutes)}
            disabled={off}
            onCommit={(raw) => { const n = toInt(raw); if (n !== undefined) update({ focus: { workMinutes: n } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.focusBreak')} htmlFor="companion-focus-break">
          <DraftInput
            id="companion-focus-break"
            type="number"
            min={1}
            max={60}
            value={String(settings.focus.breakMinutes)}
            disabled={off}
            onCommit={(raw) => { const n = toInt(raw); if (n !== undefined) update({ focus: { breakMinutes: n } }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.moreRemindersTitle')} collapsible defaultOpen={false}>
        <SettingRow label={t('companion.settings.taskEnabled')} htmlFor="companion-task" hint={t('companion.settings.taskHint')}>
          <input
            id="companion-task"
            type="checkbox"
            checked={settings.taskReminder.enabled}
            disabled={off}
            onChange={(e) => { update({ taskReminder: { enabled: e.target.checked } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.taskTime')} htmlFor="companion-task-time" nested>
          <DraftInput
            id="companion-task-time"
            type="time"
            value={settings.taskReminder.time}
            disabled={off || !settings.taskReminder.enabled}
            onCommit={(v) => { if (v !== '') update({ taskReminder: { time: v } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.noteOfDayEnabled')} htmlFor="companion-nod" hint={t('companion.settings.noteOfDayHint')}>
          <input
            id="companion-nod"
            type="checkbox"
            checked={settings.noteOfDay.enabled}
            disabled={off}
            onChange={(e) => { update({ noteOfDay: { enabled: e.target.checked } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.noteOfDayTime')} htmlFor="companion-nod-time" nested>
          <DraftInput
            id="companion-nod-time"
            type="time"
            value={settings.noteOfDay.time}
            disabled={off || !settings.noteOfDay.enabled}
            onCommit={(v) => { if (v !== '') update({ noteOfDay: { time: v } }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.soundTitle')} collapsible defaultOpen={false}>
        <SettingRow label={t('companion.settings.soundEnabled')} htmlFor="companion-sound">
          <input
            id="companion-sound"
            type="checkbox"
            checked={settings.sound.enabled}
            disabled={off}
            onChange={(e) => { update({ sound: { enabled: e.target.checked } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.soundVolume')} htmlFor="companion-volume" nested>
          <input
            id="companion-volume"
            type="range"
            min={0}
            max={100}
            value={Math.round(settings.sound.volume * 100)}
            disabled={off || !settings.sound.enabled}
            onChange={(e) => { update({ sound: { volume: Number(e.target.value) / 100 } }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.careTitle')} collapsible defaultOpen={false} description={t('companion.settings.careIntro')}>
        <SettingRow label={t('companion.settings.careEnabled')} htmlFor="companion-care" hint={t('companion.settings.careHint')}>
          <input
            id="companion-care"
            type="checkbox"
            checked={settings.care.enabled}
            disabled={off}
            onChange={(e) => { update({ care: { enabled: e.target.checked } }) }}
          />
        </SettingRow>
        <p className="setting-row__hint">
          {t('companion.settings.streak', { days: String(progress.streak), best: String(progress.bestStreak) })}
        </p>
        <ul className="companion-badges" aria-label={t('companion.settings.badgesTitle')}>
          {BADGE_IDS.map((id) => {
            const earned = progress.badges.includes(id)
            return (
              <li key={id} className={earned ? 'companion-badge companion-badge--earned' : 'companion-badge'}>
                {t(badgeKey(id))}
                <span className="companion-badge__state">
                  {' '}{earned ? t('companion.settings.badgeEarned') : t('companion.settings.badgeOpen')}
                </span>
              </li>
            )
          })}
        </ul>
      </SettingSection>

      <SettingSection title={t('companion.settings.extraTitle')} collapsible defaultOpen={false} description={t('companion.settings.extraIntro', { max: String(MAX_EXTRA_CREATURES) })}>
        {COMPANION_CREATURES.map((id) => {
          const on = settings.extraCreatures.includes(id)
          const full = !on && settings.extraCreatures.length >= MAX_EXTRA_CREATURES
          return (
            <SettingRow key={id} label={t(CREATURE_LABELS[id])} htmlFor={`companion-extra-${id}`}>
              <input
                id={`companion-extra-${id}`}
                type="checkbox"
                checked={on}
                disabled={off || full}
                onChange={(e) => { toggleExtra(id, e.target.checked) }}
              />
            </SettingRow>
          )
        })}
      </SettingSection>
    </>
  )
}
