import { useState, type FormEvent } from 'react'
import { useAuthContext } from '../state/authContext'
import { useTranslation } from '../i18n'
import type { IApiClient } from '../api'
import { PasswordInput } from './PasswordInput'
import { Button, SettingSection } from './settings/ui'

/** Props for the ChangePasswordPage component. */
export interface ChangePasswordPageProps {
  /** API client instance for making password change requests. */
  apiClient: IApiClient
  /** When true, uses profile-style classes instead of login-page wrapper (for settings panel embedding). */
  embedded?: boolean
}

/**
 * Change password page component shown when mustChangePassword is true.
 * Renders current password, new password, and confirm password fields.
 * Performs client-side validation before calling the API.
 */
export function ChangePasswordPage({ apiClient, embedded }: ChangePasswordPageProps) {
  const { authState, authDispatch } = useAuthContext()
  const { t } = useTranslation()

  const userName = authState.user?.displayName || authState.user?.username || null

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')

  const [currentPasswordError, setCurrentPasswordError] = useState<string | null>(null)
  const [newPasswordError, setNewPasswordError] = useState<string | null>(null)
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null)

  const [apiError, setApiError] = useState<string | null>(null)
  const [isPending, setIsPending] = useState(false)

  /**
   * Validates all fields client-side.
   * Sets per-field error messages and returns whether validation passed.
   */
  function validate(): boolean {
    let valid = true

    if (currentPassword === '') {
      setCurrentPasswordError(t('auth.currentPasswordRequired'))
      valid = false
    } else {
      setCurrentPasswordError(null)
    }

    if (newPassword.length < 8) {
      setNewPasswordError(t('auth.newPasswordTooShort'))
      valid = false
    } else if (newPassword === currentPassword) {
      setNewPasswordError(t('auth.newPasswordSameAsCurrent'))
      valid = false
    } else {
      setNewPasswordError(null)
    }

    if (confirmPassword !== newPassword) {
      setConfirmPasswordError(t('auth.passwordsDoNotMatch'))
      valid = false
    } else {
      setConfirmPasswordError(null)
    }

    return valid
  }

  /**
   * Handles form submission: validates, calls API, dispatches PASSWORD_CHANGED on success.
   */
  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault()
    setApiError(null)

    if (!validate()) {
      return
    }

    setIsPending(true)

    try {
      await apiClient.changePassword(currentPassword, newPassword)
      authDispatch({ type: 'PASSWORD_CHANGED' })
    } catch (err: unknown) {
      if (err !== null && typeof err === 'object' && 'message' in err) {
        setApiError((err as { message: string }).message)
      } else {
        setApiError(t('auth.changePasswordFailed'))
      }
    } finally {
      setIsPending(false)
    }
  }

  // Embedded (settings window) uses the shared settings look; the forced-change page keeps the login look.
  const formClass = embedded ? 'st-form' : 'login-form'
  const fieldClass = embedded ? 'st-field' : 'login-field'
  const labelClass = embedded ? 'st-field__label' : 'login-label'
  const inputClass = embedded ? 'st-input' : 'login-input'
  const fieldErrorClass = embedded ? 'st-message st-message--error' : 'login-field-error'

  const formContent = (
    <form className={formClass} onSubmit={handleSubmit} noValidate>
      {!embedded && <h1 className="login-title">{t('auth.changePassword')}</h1>}
      {userName && (
        <p className={embedded ? 'st-field__label' : 'change-password-user'}>
          {t('auth.changePasswordFor', { name: userName })}
        </p>
      )}
      {!embedded && (
        <p className="change-password-info">
          {t('auth.changePasswordInfo')}
        </p>
      )}

      <div className={fieldClass}>
        <label className={labelClass} htmlFor="change-current-password">
          {t('auth.currentPassword')}
        </label>
        <PasswordInput
          id="change-current-password"
          className={inputClass}
          maxLength={128}
          value={currentPassword}
          onChange={(e) => {
            setCurrentPassword(e.target.value)
            if (currentPasswordError) setCurrentPasswordError(null)
          }}
          aria-invalid={currentPasswordError !== null}
          aria-describedby={currentPasswordError ? 'change-current-password-error' : undefined}
          autoComplete="current-password"
        />
        {currentPasswordError && (
          <p id="change-current-password-error" className={fieldErrorClass} role="alert">
            {currentPasswordError}
          </p>
        )}
      </div>

      <div className={fieldClass}>
        <label className={labelClass} htmlFor="change-new-password">
          {t('auth.newPassword')}
        </label>
        <PasswordInput
          id="change-new-password"
          className={inputClass}
          maxLength={128}
          value={newPassword}
          onChange={(e) => {
            setNewPassword(e.target.value)
            if (newPasswordError) setNewPasswordError(null)
          }}
          aria-invalid={newPasswordError !== null}
          aria-describedby={newPasswordError ? 'change-new-password-error' : undefined}
          autoComplete="new-password"
        />
        {newPasswordError && (
          <p id="change-new-password-error" className={fieldErrorClass} role="alert">
            {newPasswordError}
          </p>
        )}
      </div>

      <div className={fieldClass}>
        <label className={labelClass} htmlFor="change-confirm-password">
          {t('auth.confirmPassword')}
        </label>
        <PasswordInput
          id="change-confirm-password"
          className={inputClass}
          maxLength={128}
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value)
            if (confirmPasswordError) setConfirmPasswordError(null)
          }}
          aria-invalid={confirmPasswordError !== null}
          aria-describedby={confirmPasswordError ? 'change-confirm-password-error' : undefined}
          autoComplete="new-password"
        />
        {confirmPasswordError && (
          <p id="change-confirm-password-error" className={fieldErrorClass} role="alert">
            {confirmPasswordError}
          </p>
        )}
      </div>

      {apiError && (
        <p className={embedded ? 'st-message st-message--error' : 'login-error'} role="alert">
          {apiError}
        </p>
      )}

      {embedded ? (
        <div className="st-actions">
          <Button type="submit" variant="primary" disabled={isPending}>
            {isPending ? t('auth.changingPassword') : t('auth.changePassword')}
          </Button>
        </div>
      ) : (
        <button
          type="submit"
          className="login-submit"
          disabled={isPending}
        >
          {isPending ? t('auth.changingPassword') : t('auth.changePassword')}
        </button>
      )}
    </form>
  )

  if (embedded) {
    return (
      <SettingSection title={t('auth.changePassword')} description={t('auth.changePasswordInfo')}>
        {formContent}
      </SettingSection>
    )
  }

  return (
    <div className="login-page">
      {formContent}
    </div>
  )
}
