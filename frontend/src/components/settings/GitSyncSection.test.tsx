import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { AppProvider, useAppContext } from '../../state'
import { GitSyncSection } from './GitSyncSection'
import type { IApiClient } from '../../api'

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault' }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const SSH_REMOTE = {
  id: 'r1', vaultId: 'v1', name: 'origin', remoteUrl: 'git@git.example.invalid:me/notes.git',
  authMethod: 'ssh-key' as const, publicKey: 'ssh-ed25519 AAAA', intervalMinutes: 15, enabled: true,
  createdAt: '', updatedAt: '',
}

function createApi() {
  return {
    getGitSyncData: vi.fn(async () => ({ branch: 'main', remotes: [SSH_REMOTE] })),
    getGitSyncStatus: vi.fn(async (_v: string, id: string) => ({ remoteId: id, lastRunAt: null, lastResult: null, lastError: null })),
    updateGitSyncRemote: vi.fn(async () => SSH_REMOTE),
  }
}

function renderSection(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <GitSyncSection />
    </AppProvider>,
  )
}

/** The remote form's own submit button (the branch field has a save button too). */
function saveFormButton(): HTMLElement {
  const form = screen.getByLabelText('Remote-URL').closest('form')
  if (!form) throw new Error('remote form not found')
  return within(form).getByRole('button', { name: /Speichern/ })
}

describe('GitSyncSection credential re-entry', () => {
  beforeEach(() => vi.clearAllMocks())

  it('asks for the key again before saving a changed URL', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    fireEvent.change(screen.getByLabelText('Remote-URL'), { target: { value: 'git@git.example.invalid:owner/private.git' } })
    fireEvent.click(saveFormButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('neu eingeben')
    expect(api.updateGitSyncRemote).not.toHaveBeenCalled()
  })

  it('saves other changes without asking for the key', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Bearbeiten/ }))
    fireEvent.click(saveFormButton())
    await waitFor(() => expect(api.updateGitSyncRemote).toHaveBeenCalled())
    const payload = api.updateGitSyncRemote.mock.calls[0] as unknown as [string, string, Record<string, unknown>]
    expect(payload[2]).not.toHaveProperty('credential')
  })
})
