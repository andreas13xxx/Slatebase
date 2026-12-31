import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { AppProvider } from '../../state'
import { AuthProvider } from '../../state/authContext'
import { WelcomeVaultSection } from './WelcomeVaultSection'
import { showToast } from '../ToastNotification'
import type { IApiClient } from '../../api'
import type { WelcomeVaultResult } from '../../types'

vi.mock('../ToastNotification', () => ({ showToast: vi.fn() }))

function renderWith(result: WelcomeVaultResult) {
  const apiClient = {
    createWelcomeVault: vi.fn().mockResolvedValue(result),
    getVaults: vi.fn().mockResolvedValue([]),
    listVaults: vi.fn().mockResolvedValue([]),
  } as unknown as IApiClient
  render(
    <AuthProvider>
      <AppProvider>
        <WelcomeVaultSection apiClient={apiClient} />
      </AppProvider>
    </AuthProvider>,
  )
}

describe('WelcomeVaultSection toast', () => {
  beforeEach(() => { vi.mocked(showToast).mockClear() })

  it('shows a success toast after a complete copy', async () => {
    renderWith({ vaultId: 'v', vaultName: 'Willkommen' })
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    expect(vi.mocked(showToast).mock.calls[0]?.[0]).toBe('success')
  })

  it('shows a warning with count and reason when files are missing', async () => {
    renderWith({ vaultId: 'v', vaultName: 'Willkommen', incomplete: { missingFiles: 2, reason: 'first failure a.md: EACCES', note: 'incomplete, 2 files missing: first failure a.md: EACCES' } })
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const [variant, message] = vi.mocked(showToast).mock.calls[0] ?? []
    expect(variant).toBe('warning')
    expect(message).toContain('2')
    expect(message).toContain('first failure a.md: EACCES')
  })

  it('says "1 Datei fehlt" for one missing file', async () => {
    renderWith({ vaultId: 'v', vaultName: 'Willkommen', incomplete: { missingFiles: 1, reason: 'a.md: EACCES', note: 'x' } })
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const message = String(vi.mocked(showToast).mock.calls[0]?.[1])
    expect(message).toContain('1 Datei fehlt')
    expect(message).not.toContain('1 Dateien')
  })

  it('names the reason when the number of missing files is unknown', async () => {
    renderWith({ vaultId: 'v', vaultName: 'Willkommen', incomplete: { missingFiles: null, reason: 'template folder not available (ENOENT)', note: 'x' } })
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(showToast).toHaveBeenCalled())
    const [variant, message] = vi.mocked(showToast).mock.calls[0] ?? []
    expect(variant).toBe('warning')
    expect(message).toContain('template folder not available (ENOENT)')
  })
})
