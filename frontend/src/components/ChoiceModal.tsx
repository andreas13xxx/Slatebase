import { AlertTriangle } from 'lucide-react'
import { useTranslation } from '../i18n'
import { useFocusTrap } from '../hooks/useFocusTrap'
import type { ChoiceDialogChoice } from '../state/dialogBridge'

export interface ChoiceModalProps {
  title: string
  message: string
  /** Buttons after the Cancel button, in display order. */
  choices: ChoiceDialogChoice[]
  onChoose: (value: string) => void
  onCancel: () => void
}

/**
 * Modal with a Cancel button and any number of action buttons (e.g. Skip / Overwrite).
 * Same look as ConfirmModal, which only has one action.
 */
export function ChoiceModal({ title, message, choices, onChoose, onCancel }: ChoiceModalProps) {
  const { t } = useTranslation()
  const containerRef = useFocusTrap<HTMLDivElement>({
    isActive: true,
    onEscape: onCancel,
    returnFocusOnDeactivate: true,
  })

  return (
    <div className="confirm-modal-overlay" onClick={onCancel} role="presentation">
      <div
        ref={containerRef}
        className="confirm-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="choice-modal-title"
        aria-describedby="choice-modal-message"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="confirm-modal-header">
          <span className="confirm-modal-icon confirm-modal-icon--danger">
            <AlertTriangle size={18} />
          </span>
          <h2 id="choice-modal-title" className="confirm-modal-title">{title}</h2>
        </div>
        <p id="choice-modal-message" className="confirm-modal-message">{message}</p>
        <div className="confirm-modal-actions">
          <button type="button" className="confirm-modal-btn confirm-modal-btn--cancel" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          {choices.map((choice) => (
            <button
              key={choice.value}
              type="button"
              className={`confirm-modal-btn confirm-modal-btn--${choice.variant ?? 'primary'}`}
              onClick={() => onChoose(choice.value)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
