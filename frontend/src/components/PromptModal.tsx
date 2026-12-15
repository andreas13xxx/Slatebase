import { useState, type FormEvent } from 'react'
import { useTranslation } from '../i18n'
import { useFocusTrap } from '../hooks/useFocusTrap'

export interface PromptModalProps {
  title: string
  label?: string | undefined
  defaultValue?: string | undefined
  confirmLabel?: string | undefined
  /** Called with the entered text (not trimmed). */
  onSubmit: (value: string) => void
  onCancel: () => void
}

/** One-line text dialog that replaces `window.prompt`. Reuses the confirm-modal chrome. */
export function PromptModal({ title, label, defaultValue = '', confirmLabel, onSubmit, onCancel }: PromptModalProps) {
  const { t } = useTranslation()
  const [value, setValue] = useState(defaultValue)
  const containerRef = useFocusTrap<HTMLFormElement>({ isActive: true, onEscape: onCancel, returnFocusOnDeactivate: true })

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    onSubmit(value)
  }

  return (
    <div className="confirm-modal-overlay" onClick={onCancel} role="presentation">
      <form
        ref={containerRef}
        className="confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-modal-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="confirm-modal-header">
          <h2 id="prompt-modal-title" className="confirm-modal-title">{title}</h2>
        </div>
        {label && <p className="confirm-modal-message">{label}</p>}
        <input
          type="text"
          className="file-explorer-create-vault-input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-label={label ?? title}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
        />
        <div className="confirm-modal-actions">
          <button type="button" className="confirm-modal-btn confirm-modal-btn--cancel" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="confirm-modal-btn confirm-modal-btn--primary">
            {confirmLabel ?? t('common.confirm')}
          </button>
        </div>
      </form>
    </div>
  )
}
