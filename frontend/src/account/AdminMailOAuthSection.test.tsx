import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { AdminMailOAuthSection } from './AdminMailOAuthSection'

function api(redirectUri: string | null = 'https://slate.example.invalid/mail-oauth/callback') {
  return {
    getAdminMailOAuthProviders: vi.fn().mockResolvedValue({
      redirectUri,
      providers: [{ provider: 'google', clientId: 'gid', secretSet: true }, { provider: 'microsoft', clientId: '', secretSet: false }],
    }),
    setAdminMailOAuthProvider: vi.fn(async (provider: string, clientId: string) => ({ provider, clientId, secretSet: true })),
  }
}

describe('AdminMailOAuthSection', () => {
  it('shows the redirect address to register and never a stored secret', async () => {
    const { container } = render(<AdminMailOAuthSection apiClient={api() as never} />)
    expect(await screen.findByDisplayValue('https://slate.example.invalid/mail-oauth/callback')).toBeInTheDocument()
    expect(screen.getByDisplayValue('gid')).toBeInTheDocument()
    expect(screen.getByText('Geheimnis gespeichert. Leer lassen, um es zu behalten.')).toBeInTheDocument()
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)

  it('warns when no redirect address can be built', async () => {
    render(<AdminMailOAuthSection apiClient={api(null) as never} />)
    expect(await screen.findByText(/Adresse für Links/)).toBeInTheDocument()
  })

  it('keeps the stored secret unless a new one is typed', async () => {
    const mock = api()
    render(<AdminMailOAuthSection apiClient={mock as never} />)
    await screen.findByDisplayValue('gid')
    fireEvent.change(screen.getAllByLabelText('Client-ID')[0]!, { target: { value: 'gid2' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Speichern' })[0]!)
    await waitFor(() => expect(mock.setAdminMailOAuthProvider).toHaveBeenCalledWith('google', 'gid2', undefined))

    fireEvent.change(screen.getAllByLabelText('Client-Geheimnis')[1]!, { target: { value: 'new-secret' } })
    fireEvent.change(screen.getAllByLabelText('Client-ID')[1]!, { target: { value: 'mid' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Speichern' })[1]!)
    await waitFor(() => expect(mock.setAdminMailOAuthProvider).toHaveBeenCalledWith('microsoft', 'mid', 'new-secret'))
  })
})
