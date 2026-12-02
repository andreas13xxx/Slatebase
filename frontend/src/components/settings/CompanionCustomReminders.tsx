/**
 * CompanionCustomReminders — the user's own reminders (text, time of day,
 * repeat). Part of the companion settings; every change saves at once.
 *
 * @module components/settings/CompanionCustomReminders
 */
import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import { useCompanionSettings } from '../../hooks/useCompanionSettings'
import { CUSTOM_REMINDER_TEXT_MAX, MAX_CUSTOM_REMINDERS } from '../../companion/defaults'
import type { CompanionCustomReminder } from '../../api'
import { SettingSection, SettingRow, Button } from './ui'

const REPEAT_LABELS: Record<CompanionCustomReminder['repeat'], TranslationKey> = {
  daily: 'companion.settings.repeatDaily',
  weekdays: 'companion.settings.repeatWeekdays',
  once: 'companion.settings.repeatOnce',
}

const REPEATS = ['daily', 'weekdays', 'once'] as const

/** New id: lower-case letters and digits only, as the server requires. */
function newReminderId(): string {
  return `r${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
}

/** Section "Own reminders". */
export function CompanionCustomReminders() {
  const { t } = useTranslation()
  const { settings, update } = useCompanionSettings()
  const list = settings.customReminders
  const off = !settings.enabled
  const [text, setText] = useState('')
  const [time, setTime] = useState('12:00')
  const [repeat, setRepeat] = useState<CompanionCustomReminder['repeat']>('daily')

  const canAdd = !off && text.trim() !== '' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) && list.length < MAX_CUSTOM_REMINDERS

  const add = () => {
    if (!canAdd) return
    update({ customReminders: [...list, { id: newReminderId(), text: text.trim(), time, repeat, enabled: true }] })
    setText('')
  }
  const change = (id: string, patch: Partial<CompanionCustomReminder>) => {
    update({ customReminders: list.map((r) => (r.id === id ? { ...r, ...patch } : r)) })
  }
  const remove = (id: string) => {
    update({ customReminders: list.filter((r) => r.id !== id) })
  }

  return (
    <SettingSection
      title={t('companion.settings.customTitle')}
      description={t('companion.settings.customIntro', { max: String(MAX_CUSTOM_REMINDERS) })}
    >
      {list.map((r) => (
        <SettingRow key={r.id} label={r.text} htmlFor={`companion-custom-${r.id}`}>
          <input
            id={`companion-custom-${r.id}`}
            type="checkbox"
            checked={r.enabled}
            disabled={off}
            aria-label={t('companion.settings.customEnabled')}
            onChange={(e) => { change(r.id, { enabled: e.target.checked }) }}
          />
          <input
            type="time"
            className="settings-field-input"
            value={r.time}
            disabled={off}
            aria-label={t('companion.settings.customTime')}
            onChange={(e) => { if (e.target.value !== '') change(r.id, { time: e.target.value }) }}
          />
          <select
            className="settings-field-input"
            value={r.repeat}
            disabled={off}
            aria-label={t('companion.settings.customRepeat')}
            onChange={(e) => {
              const next = REPEATS.find((v) => v === e.target.value)
              if (next) change(r.id, { repeat: next })
            }}
          >
            {REPEATS.map((v) => <option key={v} value={v}>{t(REPEAT_LABELS[v])}</option>)}
          </select>
          <Button type="button" variant="ghost" size="sm" onClick={() => { remove(r.id) }}>
            <Trash2 size={14} aria-hidden="true" /> {t('settingsUi.remove')}
          </Button>
        </SettingRow>
      ))}

      <SettingRow label={t('companion.settings.customText')} htmlFor="companion-custom-text">
        <input
          id="companion-custom-text"
          type="text"
          className="settings-field-input"
          value={text}
          maxLength={CUSTOM_REMINDER_TEXT_MAX}
          disabled={off || list.length >= MAX_CUSTOM_REMINDERS}
          onChange={(e) => { setText(e.target.value) }}
          onKeyDown={(e) => { if (e.key === 'Enter') add() }}
        />
        <input
          type="time"
          className="settings-field-input"
          value={time}
          disabled={off}
          aria-label={t('companion.settings.customTime')}
          onChange={(e) => { setTime(e.target.value) }}
        />
        <select
          className="settings-field-input"
          value={repeat}
          disabled={off}
          aria-label={t('companion.settings.customRepeat')}
          onChange={(e) => {
            const next = REPEATS.find((v) => v === e.target.value)
            if (next) setRepeat(next)
          }}
        >
          {REPEATS.map((v) => <option key={v} value={v}>{t(REPEAT_LABELS[v])}</option>)}
        </select>
        <Button type="button" size="sm" disabled={!canAdd} onClick={add}>
          {t('companion.settings.customAdd')}
        </Button>
      </SettingRow>
    </SettingSection>
  )
}
