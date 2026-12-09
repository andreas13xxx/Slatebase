/* eslint-disable jsx-a11y-x/no-interactive-element-to-noninteractive-role -- the card layout (display: block) drops native table semantics, so the cells carry explicit roles; a <td> is not interactive here */
import { useState, useCallback, type FormEvent } from 'react'
import { UserCog, KeyRound, Fingerprint, Ban, Unlock, Trash2 } from 'lucide-react'
import type { IApiClient } from '../api'
import type { UserRole } from '../state/authState'
import { useTranslation } from '../i18n'
import { extractErrorMessage } from '../utils/error'
import { usePaginatedResource } from '../hooks/usePaginatedResource'
import { ConfirmModal } from './ConfirmModal'
import { SettingSection, Button, SettingsPageHeading } from './settings/ui'
import { PasswordInput } from './PasswordInput'
import { createAccountApi } from '../account/accountApi'
import '../account/account.css'

// ─── Types ───────────────────────────────────────────────────────────────────

/** User info as returned by the admin user list endpoint. */
interface AdminUserInfo {
  userId: string
  username: string
  displayName: string
  email: string
  role: UserRole
  suspended: boolean
  mustChangePassword: boolean
  createdAt: string
  /** Address confirmed by mailed link (admin list only). */
  emailVerified?: boolean
  /** Number of registered passkeys (admin list only). */
  passkeyCount?: number
}

/** Paginated response from the admin users endpoint. */
interface PaginatedUsersResponse {
  items: AdminUserInfo[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

/** Props for the AdminUsersPage component. */
export interface AdminUsersPageProps {
  /** API client instance for making authenticated requests. */
  apiClient: IApiClient
}

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * Admin user management page.
 * Displays a paginated user list with actions to create, delete,
 * change role, reset password, and suspend/unsuspend users.
 */
export function AdminUsersPage({ apiClient }: AdminUsersPageProps) {
  const { t, locale } = useTranslation()

  // ─── Create user form state ──────────────────────────────────────────────
  const [newUsername, setNewUsername] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState<UserRole>('user')
  const [newLanguage, setNewLanguage] = useState<'de' | 'en'>(locale)
  const [createLoading, setCreateLoading] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createSuccess, setCreateSuccess] = useState<string | null>(null)

  // ─── Action feedback state ───────────────────────────────────────────────
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  // ─── Confirmation dialog state ───────────────────────────────────────────
  const [confirmDialog, setConfirmDialog] = useState<{
    message: string
    onConfirm: () => void
  } | null>(null)

  // ─── Temporary password display ──────────────────────────────────────────
  const [tempPassword, setTempPassword] = useState<string | null>(null)

  const PAGE_SIZE = 20

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /**
   * Makes an authenticated JSON request to the given API path.
   * Throws an object with { code, message } on error.
   */
  async function adminFetch<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {}

    const csrfToken = apiClient.getCsrfToken()
    if (csrfToken && (method === 'POST' || method === 'PUT' || method === 'DELETE')) {
      headers['X-CSRF-Token'] = csrfToken
    }

    if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    const init: RequestInit = { method, headers }
    if (body !== undefined) {
      init.body = JSON.stringify(body)
    }

    const response = await fetch(path, init)

    if (response.status === 204) {
      return undefined as T
    }

    const text = await response.text()
    const data = text ? JSON.parse(text) : undefined

    if (!response.ok) {
      const errorMessage = data?.message ?? t('admin.users.requestFailed', { status: String(response.status) })
      throw { code: data?.code ?? 'UNKNOWN', message: errorMessage }
    }

    return data as T
  }

  // ─── Load users ──────────────────────────────────────────────────────────

  const fetchUsersPage = useCallback(async (targetPage: number): Promise<PaginatedUsersResponse> => {
    return adminFetch<PaginatedUsersResponse>(
      'GET',
      `/api/v1/admin/users?page=${targetPage}&pageSize=${PAGE_SIZE}`,
    )
  }, [apiClient])

  const {
    items: users,
    page,
    totalPages,
    total,
    loading: listLoading,
    error: listError,
    loadPage: loadUsers,
  } = usePaginatedResource(fetchUsersPage, t('admin.users.unknownError'))

  // ─── Create user ────────────────────────────────────────────────────────

  async function handleCreateUser(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault()
    setCreateError(null)
    setCreateSuccess(null)
    setCreateLoading(true)

    try {
      await adminFetch<AdminUserInfo>('POST', '/api/v1/admin/users', {
        username: newUsername,
        password: newPassword,
        role: newRole,
        preferredLanguage: newLanguage,
      })
      setCreateSuccess(t('admin.users.createSuccess', { username: newUsername }))
      setNewUsername('')
      setNewPassword('')
      setNewRole('user')
      setNewLanguage(locale)
      void loadUsers(page)
    } catch (err: unknown) {
      setCreateError(extractErrorMessage(err, t('admin.users.unknownError')))
    } finally {
      setCreateLoading(false)
    }
  }

  // ─── User actions ───────────────────────────────────────────────────────

  function handleDeleteUser(user: AdminUserInfo): void {
    setConfirmDialog({
      message: t('admin.users.deleteConfirm', { username: user.username }),
      onConfirm: async () => {
        setConfirmDialog(null)
        setActionError(null)
        setActionSuccess(null)
        try {
          await adminFetch<void>('DELETE', `/api/v1/admin/users/${user.userId}`)
          setActionSuccess(t('admin.users.deleteSuccess', { username: user.username }))
          void loadUsers(page)
        } catch (err: unknown) {
          setActionError(extractErrorMessage(err, t('admin.users.unknownError')))
        }
      },
    })
  }

  function handleRemovePasskeys(user: AdminUserInfo): void {
    setConfirmDialog({
      message: t('account.users.removePasskeysConfirm', { username: user.username }),
      onConfirm: async () => {
        setConfirmDialog(null)
        setActionError(null)
        setActionSuccess(null)
        try {
          const { removed } = await createAccountApi(() => apiClient.getCsrfToken()).removeUserPasskeys(user.userId)
          setActionSuccess(t('account.users.removePasskeysDone', { username: user.username, count: removed }))
          void loadUsers(page)
        } catch (err: unknown) {
          setActionError(extractErrorMessage(err, t('admin.users.unknownError')))
        }
      },
    })
  }

  async function handleChangeRole(user: AdminUserInfo): Promise<void> {
    setActionError(null)
    setActionSuccess(null)
    const newRoleValue: UserRole = user.role === 'admin' ? 'user' : 'admin'
    try {
      await adminFetch<unknown>('PUT', `/api/v1/admin/users/${user.userId}/role`, {
        role: newRoleValue,
      })
      setActionSuccess(
        t('admin.users.roleChangeSuccess', { username: user.username, role: newRoleValue }),
      )
      void loadUsers(page)
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err, t('admin.users.unknownError')))
    }
  }

  async function handleResetPassword(user: AdminUserInfo): Promise<void> {
    setActionError(null)
    setActionSuccess(null)
    setTempPassword(null)
    try {
      const result = await adminFetch<{ userId: string; temporaryPassword: string }>(
        'PUT',
        `/api/v1/admin/users/${user.userId}/password`,
      )
      setTempPassword(result.temporaryPassword)
      setActionSuccess(
        t('admin.users.passwordResetSuccess', { username: user.username }),
      )
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err, t('admin.users.unknownError')))
    }
  }

  async function handleToggleSuspend(user: AdminUserInfo): Promise<void> {
    setActionError(null)
    setActionSuccess(null)
    const endpoint = user.suspended ? 'unsuspend' : 'suspend'
    try {
      await adminFetch<unknown>(
        'PUT',
        `/api/v1/admin/users/${user.userId}/${endpoint}`,
      )
      setActionSuccess(
        user.suspended
          ? t('admin.users.unsuspendSuccess', { username: user.username })
          : t('admin.users.suspendSuccess', { username: user.username }),
      )
      void loadUsers(page)
    } catch (err: unknown) {
      setActionError(extractErrorMessage(err, t('admin.users.unknownError')))
    }
  }

  /**
   * Formats an ISO 8601 date string to a localized date.
   */
  function formatDate(isoDate: string): string {
    try {
      return new Date(isoDate).toLocaleDateString(locale === 'de' ? 'de-DE' : 'en-US', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      })
    } catch {
      return isoDate
    }
  }

  // ─── Render ──────────────────────────────────────────────────────────────

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('admin.users.title')}</SettingsPageHeading>

      {/* Action feedback */}
      {actionError && (
        <div className="st-message st-message--error" role="alert">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="st-message st-message--success" role="status">
          {actionSuccess}
        </div>
      )}
      {tempPassword && (
        <div className="st-message admin-users-message--info" role="status">
          {t('admin.users.tempPassword')} <code>{tempPassword}</code>
        </div>
      )}

      {/* Create user form */}
      <SettingSection title={t('admin.users.createTitle')}>
        <form className="st-form" onSubmit={handleCreateUser} noValidate>
          <div className="st-field">
            <label className="st-field__label" htmlFor="admin-create-username">{t('admin.users.usernameLabel')}</label>
            <input
              id="admin-create-username"
              className="st-input"
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder={t('admin.users.usernamePlaceholder')}
              maxLength={64}
              required
            />
          </div>
          <div className="st-field">
            <label className="st-field__label" htmlFor="admin-create-password">{t('admin.users.passwordLabel')}</label>
            <PasswordInput
              id="admin-create-password"
              className="st-input"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t('admin.users.passwordPlaceholder')}
              maxLength={128}
              required
            />
          </div>
          <div className="st-field">
            <label className="st-field__label" htmlFor="admin-create-role">{t('admin.users.roleLabel')}</label>
            <select
              id="admin-create-role"
              className="st-select"
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
            >
              <option value="user">{t('admin.users.roleUser')}</option>
              <option value="admin">{t('admin.users.roleAdmin')}</option>
            </select>
          </div>
          <div className="st-field">
            <label className="st-field__label" htmlFor="admin-create-language">{t('profile.preferredLanguage')}</label>
            <select
              id="admin-create-language"
              className="st-select"
              value={newLanguage}
              onChange={(e) => setNewLanguage(e.target.value as 'de' | 'en')}
            >
              <option value="de">{t('profile.languageDe')}</option>
              <option value="en">{t('profile.languageEn')}</option>
            </select>
          </div>
          <div className="st-actions">
            <Button type="submit" variant="primary" disabled={createLoading}>
              {createLoading ? t('admin.users.creating') : t('admin.users.create')}
            </Button>
          </div>
        </form>
        {createError && (
          <p className="st-message st-message--error" role="alert">
            {createError}
          </p>
        )}
        {createSuccess && (
          <p className="st-message st-message--success" role="status">
            {createSuccess}
          </p>
        )}
      </SettingSection>

      {/* User list */}
      <SettingSection title={`${t('admin.users.listTitle')} (${total})`}>
        {listLoading && <p className="admin-users-loading">{t('admin.users.loading')}</p>}
        {listError && (
          <p className="st-message st-message--error" role="alert">
            {listError}
          </p>
        )}

        {!listLoading && users.length === 0 && !listError && (
          <p>{t('admin.users.empty')}</p>
        )}

        {users.length > 0 && (
          <div className="admin-users-table-wrapper">
            <table className="st-table admin-users-table data-table data-table--cards" role="table">
              <thead>
                <tr role="row">
                  <th role="columnheader">{t('admin.users.tableUsername')}</th>
                  <th role="columnheader">{t('admin.users.tableDisplayName')}</th>
                  <th role="columnheader">{t('admin.users.tableEmail')}</th>
                  <th role="columnheader">{t('admin.users.tableRole')}</th>
                  <th role="columnheader">{t('admin.users.tableStatus')}</th>
                  <th role="columnheader">{t('admin.users.tableCreated')}</th>
                  <th role="columnheader">{t('admin.users.tableActions')}</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr role="row" key={user.userId} className={user.suspended ? 'admin-users-row--suspended' : ''}>
                    <td role="cell" data-label={t('admin.users.tableUsername')}>{user.username}</td>
                    <td role="cell" data-label={t('admin.users.tableDisplayName')}>{user.displayName}</td>
                    <td role="cell" data-label={t('admin.users.tableEmail')}>
                      {user.email || '—'}
                      {user.email !== '' && (
                        <span className={`account-badge ${user.emailVerified === true ? 'account-badge--ok' : 'account-badge--warn'}`}>
                          {user.emailVerified === true ? t('account.users.emailVerified') : t('account.users.emailUnverified')}
                        </span>
                      )}
                    </td>
                    <td role="cell" data-label={t('admin.users.tableRole')}>{user.role === 'admin' ? t('admin.users.roleAdmin') : t('admin.users.roleUser')}</td>
                    <td role="cell" data-label={t('admin.users.tableStatus')}>{user.suspended ? t('admin.users.statusSuspended') : t('admin.users.statusActive')}</td>
                    <td role="cell" data-label={t('admin.users.tableCreated')}>{formatDate(user.createdAt)}</td>
                    <td role="cell" className="admin-users-actions">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleChangeRole(user)}
                        title={user.role === 'admin' ? t('admin.users.changeRoleToUser') : t('admin.users.changeRoleToAdmin')}
                        aria-label={t('admin.users.changeRole')}
                      >
                        <UserCog size={15} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleResetPassword(user)}
                        title={t('admin.users.resetPassword')}
                        aria-label={t('admin.users.resetPassword')}
                      >
                        <KeyRound size={15} />
                      </Button>
                      {(user.passkeyCount ?? 0) > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleRemovePasskeys(user)}
                          title={`${t('account.users.removePasskeys')} (${t('account.users.passkeyCount', { count: user.passkeyCount ?? 0 })})`}
                          aria-label={`${t('account.users.removePasskeys')}: ${user.username}`}
                        >
                          <Fingerprint size={15} />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleToggleSuspend(user)}
                        title={user.suspended ? t('admin.users.unsuspendTitle') : t('admin.users.suspendTitle')}
                        aria-label={user.suspended ? t('admin.users.unsuspend') : t('admin.users.suspend')}
                      >
                        {user.suspended ? <Unlock size={15} /> : <Ban size={15} />}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="admin-users-btn--danger"
                        onClick={() => handleDeleteUser(user)}
                        title={t('admin.users.deleteUserTitle')}
                        aria-label={t('admin.users.deleteUser')}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination controls */}
        {totalPages > 1 && (
          <div className="st-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => void loadUsers(page - 1)}
            >
              {t('admin.users.previousPage')}
            </Button>
            <span className="admin-users-pagination-info">
              {t('admin.users.pageInfo', { page: String(page), totalPages: String(totalPages) })}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => void loadUsers(page + 1)}
            >
              {t('admin.users.nextPage')}
            </Button>
          </div>
        )}
      </SettingSection>

      {/* Confirmation dialog */}
      <ConfirmModal
        open={confirmDialog !== null}
        title={t('admin.users.deleteUserTitle')}
        message={confirmDialog?.message ?? ''}
        confirmLabel={t('admin.users.confirm')}
        cancelLabel={t('common.cancel')}
        variant="danger"
        onConfirm={() => confirmDialog?.onConfirm()}
        onCancel={() => setConfirmDialog(null)}
      />
    </div>
  )
}


