/**
 * CompanionSection — settings of the virtual companion for the open vault.
 *
 * Lives under "Integrationen" next to Git-Sync and Mail-Import. Like those it
 * is per vault (and per user): the values are the `companion` field of the
 * user's settings for this vault. Every control saves at once; the store
 * debounces the network request.
 *
 * @module components/settings/CompanionSection
 */
import { useCallback, useRef, useState } from 'react'
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import { useCompanionSettings } from '../../hooks/useCompanionSettings'
import { COMPANION_CREATURES, COMPANION_NAME_MAX_LENGTH, type BuiltinCreature } from '../../companion/defaults'
import { CompanionSprite } from '../../companion/CompanionSprite'
import { EXERCISE_IDS, exerciseKey } from '../../companion/exercises'
import { useCommitOnUnmount } from '../context-panel/property-controls/useCommitOnUnmount'
import { SettingSection, SettingRow, Button } from './ui'
import { CompanionCustomReminders } from './CompanionCustomReminders'

interface DraftInputProps {
  id: string
  type: 'text' | 'number' | 'time'
  value: string
  disabled?: boolean
  min?: number
  max?: number
  maxLength?: number
  /** Called with the typed value on blur, Enter and unmount. */
  onCommit: (value: string) => void
}

/**
 * Input that keeps what is typed locally and commits on blur, Enter or unmount.
 * Native number and time inputs fire `change` per digit or segment; committing
 * each one would snap the field back to a half-typed, invalid value.
 */
function DraftInput({ id, type, value, disabled, min, max, maxLength, onCommit }: DraftInputProps) {
  const [draft, setDraft] = useState(value)
  const [shownValue, setShownValue] = useState(value)
  const dirty = useRef(false)

  // A change from outside (reset, another tab) replaces the draft.
  if (value !== shownValue) {
    setShownValue(value)
    setDraft(value)
  }

  const flush = useCallback(() => {
    if (!dirty.current) return
    dirty.current = false
    onCommit(draft)
  }, [draft, onCommit])
  useCommitOnUnmount(flush)

  return (
    <input
      id={id}
      type={type}
      className="settings-field-input"
      value={draft}
      disabled={disabled}
      min={min}
      max={max}
      maxLength={maxLength}
      onChange={(e) => { dirty.current = true; setDraft(e.target.value) }}
      onBlur={flush}
      onKeyDown={(e) => { if (e.key === 'Enter') flush() }}
    />
  )
}

/** Settings page of the companion. */
export function CompanionSection() {
  const { t } = useTranslation()
  const { settings, update, reset } = useCompanionSettings()
  const off = !settings.enabled
  const { reminders } = settings

  const creatureLabels: Record<BuiltinCreature, TranslationKey> = {
    cat: 'companion.settings.creatureCat',
    ghost: 'companion.settings.creatureGhost',
    dog: 'companion.settings.creatureDog',
    owl: 'companion.settings.creatureOwl',
    axolotl: 'companion.settings.creatureAxolotl',
  }
  const sizeLabels: Record<typeof settings.size, TranslationKey> = {
    small: 'companion.settings.sizeSmall',
    medium: 'companion.settings.sizeMedium',
    large: 'companion.settings.sizeLarge',
  }
  const speedLabels: Record<typeof settings.speed, TranslationKey> = {
    slow: 'companion.settings.speedSlow',
    normal: 'companion.settings.speedNormal',
    fast: 'companion.settings.speedFast',
  }
  const typingLabels: Record<typeof settings.whileTyping, TranslationKey> = {
    hide: 'companion.settings.whileTypingHide',
    shrink: 'companion.settings.whileTypingShrink',
    none: 'companion.settings.whileTypingNone',
  }
  const goalLabels: Record<typeof settings.wordGoal.show, TranslationKey> = {
    never: 'companion.settings.wordGoalNever',
    onClick: 'companion.settings.wordGoalOnClick',
    bubble: 'companion.settings.wordGoalBubble',
  }

  const toNumber = (raw: string): number | undefined => {
    const n = Number(raw)
    return raw.trim() !== '' && Number.isInteger(n) ? n : undefined
  }

  return (
    <>
      <SettingSection title={t('commonUi.c_sl_companion')} description={t('companion.settings.intro')}>
        <SettingRow label={t('companion.settings.enabled')} htmlFor="companion-enabled">
          <input
            id="companion-enabled"
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => { update({ enabled: e.target.checked }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.generalTitle')}>
        <SettingRow label={t('companion.settings.creature')} htmlFor="companion-creature">
          <select
            id="companion-creature"
            className="settings-field-input"
            value={settings.creature}
            disabled={off}
            onChange={(e) => {
              const next = COMPANION_CREATURES.find((c) => c === e.target.value)
              if (next) update({ creature: next })
            }}
          >
            {COMPANION_CREATURES.map((c) => (
              <option key={c} value={c}>{t(creatureLabels[c])}</option>
            ))}
          </select>
          <span className="companion-preview" aria-hidden="true">
            <CompanionSprite creature={settings.creature} state="idle" facing="left" />
          </span>
        </SettingRow>

        <SettingRow label={t('companion.settings.name')} htmlFor="companion-name" hint={t('companion.settings.nameHint')}>
          <DraftInput
            id="companion-name"
            type="text"
            value={settings.name}
            disabled={off}
            maxLength={COMPANION_NAME_MAX_LENGTH}
            onCommit={(value) => { update({ name: value }) }}
          />
        </SettingRow>

        <SettingRow label={t('companion.settings.size')} htmlFor="companion-size">
          <select
            id="companion-size"
            className="settings-field-input"
            value={settings.size}
            disabled={off}
            onChange={(e) => { update({ size: e.target.value as typeof settings.size }) }}
          >
            {(Object.keys(sizeLabels) as Array<typeof settings.size>).map((key) => (
              <option key={key} value={key}>{t(sizeLabels[key])}</option>
            ))}
          </select>
        </SettingRow>

        <SettingRow label={t('companion.settings.speed')} htmlFor="companion-speed">
          <select
            id="companion-speed"
            className="settings-field-input"
            value={settings.speed}
            disabled={off}
            onChange={(e) => { update({ speed: e.target.value as typeof settings.speed }) }}
          >
            {(Object.keys(speedLabels) as Array<typeof settings.speed>).map((key) => (
              <option key={key} value={key}>{t(speedLabels[key])}</option>
            ))}
          </select>
        </SettingRow>

        <SettingRow label={t('companion.settings.whileTyping')} htmlFor="companion-typing">
          <select
            id="companion-typing"
            className="settings-field-input"
            value={settings.whileTyping}
            disabled={off}
            onChange={(e) => { update({ whileTyping: e.target.value as typeof settings.whileTyping }) }}
          >
            {(Object.keys(typingLabels) as Array<typeof settings.whileTyping>).map((key) => (
              <option key={key} value={key}>{t(typingLabels[key])}</option>
            ))}
          </select>
        </SettingRow>

        <SettingRow label={t('companion.settings.followPointer')} htmlFor="companion-pointer">
          <input
            id="companion-pointer"
            type="checkbox"
            checked={settings.followPointer}
            disabled={off}
            onChange={(e) => { update({ followPointer: e.target.checked }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.remindersTitle')}>
        <SettingRow label={t('companion.settings.breakEnabled')} htmlFor="companion-break">
          <input
            id="companion-break"
            type="checkbox"
            checked={reminders.break.enabled}
            disabled={off}
            onChange={(e) => { update({ reminders: { break: { enabled: e.target.checked } } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.breakEvery')} htmlFor="companion-break-every" nested>
          <DraftInput
            id="companion-break-every"
            type="number"
            min={10}
            max={180}
            value={String(reminders.break.everyMinutes)}
            disabled={off || !reminders.break.enabled}
            onCommit={(raw) => {
              const n = toNumber(raw)
              if (n !== undefined) update({ reminders: { break: { everyMinutes: n } } })
            }}
          />
        </SettingRow>

        <SettingRow label={t('companion.settings.stretchEnabled')} htmlFor="companion-stretch">
          <input
            id="companion-stretch"
            type="checkbox"
            checked={reminders.stretch.enabled}
            disabled={off}
            onChange={(e) => { update({ reminders: { stretch: { enabled: e.target.checked } } }) }}
          />
        </SettingRow>
        <fieldset className="companion-exercises" disabled={off || !reminders.stretch.enabled}>
          <legend>{t('companion.settings.exercises')}</legend>
          {EXERCISE_IDS.map((id) => {
            const disabled = reminders.stretch.disabledExercises.includes(id)
            return (
              <SettingRow key={id} label={t(exerciseKey(id))} htmlFor={`companion-ex-${id}`} nested>
                <input
                  id={`companion-ex-${id}`}
                  type="checkbox"
                  checked={!disabled}
                  onChange={(e) => {
                    const rest = reminders.stretch.disabledExercises.filter((x) => x !== id)
                    update({ reminders: { stretch: { disabledExercises: e.target.checked ? rest : [...rest, id] } } })
                  }}
                />
              </SettingRow>
            )
          })}
        </fieldset>

        <SettingRow label={t('companion.settings.dailyEnabled')} htmlFor="companion-daily">
          <input
            id="companion-daily"
            type="checkbox"
            checked={reminders.daily.enabled}
            disabled={off}
            onChange={(e) => { update({ reminders: { daily: { enabled: e.target.checked } } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.dailyTime')} htmlFor="companion-daily-time" nested>
          <DraftInput
            id="companion-daily-time"
            type="time"
            value={reminders.daily.time}
            disabled={off || !reminders.daily.enabled}
            onCommit={(value) => { update({ reminders: { daily: { time: value } } }) }}
          />
        </SettingRow>

        <SettingRow label={t('companion.settings.snooze')} htmlFor="companion-snooze">
          <DraftInput
            id="companion-snooze"
            type="number"
            min={1}
            max={60}
            value={String(reminders.snoozeMinutes)}
            disabled={off}
            onCommit={(raw) => {
              const n = toNumber(raw)
              if (n !== undefined) update({ reminders: { snoozeMinutes: n } })
            }}
          />
        </SettingRow>

        <SettingRow label={t('companion.settings.quietEnabled')} htmlFor="companion-quiet">
          <input
            id="companion-quiet"
            type="checkbox"
            checked={reminders.quietHours.enabled}
            disabled={off}
            onChange={(e) => { update({ reminders: { quietHours: { enabled: e.target.checked } } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.quietFrom')} htmlFor="companion-quiet-from" nested>
          <DraftInput
            id="companion-quiet-from"
            type="time"
            value={reminders.quietHours.from}
            disabled={off || !reminders.quietHours.enabled}
            onCommit={(value) => { update({ reminders: { quietHours: { from: value } } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.quietTo')} htmlFor="companion-quiet-to" nested>
          <DraftInput
            id="companion-quiet-to"
            type="time"
            value={reminders.quietHours.to}
            disabled={off || !reminders.quietHours.enabled}
            onCommit={(value) => { update({ reminders: { quietHours: { to: value } } }) }}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title={t('companion.settings.wordsTitle')}>
        <SettingRow label={t('companion.settings.wordGoalEnabled')} htmlFor="companion-goal">
          <input
            id="companion-goal"
            type="checkbox"
            checked={settings.wordGoal.enabled}
            disabled={off}
            onChange={(e) => { update({ wordGoal: { enabled: e.target.checked } }) }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.wordGoalPerDay')} htmlFor="companion-goal-words" nested>
          <DraftInput
            id="companion-goal-words"
            type="number"
            min={1}
            max={100000}
            value={String(settings.wordGoal.perDay)}
            disabled={off || !settings.wordGoal.enabled}
            onCommit={(raw) => {
              const n = toNumber(raw)
              if (n !== undefined) update({ wordGoal: { perDay: n } })
            }}
          />
        </SettingRow>
        <SettingRow label={t('companion.settings.wordGoalShow')} htmlFor="companion-goal-show" nested>
          <select
            id="companion-goal-show"
            className="settings-field-input"
            value={settings.wordGoal.show}
            disabled={off || !settings.wordGoal.enabled}
            onChange={(e) => { update({ wordGoal: { show: e.target.value as typeof settings.wordGoal.show } }) }}
          >
            {(Object.keys(goalLabels) as Array<typeof settings.wordGoal.show>).map((key) => (
              <option key={key} value={key}>{t(goalLabels[key])}</option>
            ))}
          </select>
        </SettingRow>
      </SettingSection>

      <CompanionCustomReminders />

      <div className="settings-actions">
        <Button variant="secondary" onClick={reset}>{t('companion.settings.reset')}</Button>
      </div>
    </>
  )
}
