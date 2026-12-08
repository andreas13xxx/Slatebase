import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { IApiClient } from '../../api'
import type { AccountSettingsView } from '../../account/accountApi'
import { routeFetch } from '../../account/test-helpers'
import { ServerConfigSection } from './ServerConfigSection'

const apiClient = {
  getCsrfToken: () => 'csrf-1',
  getAdminMailOAuthProviders: () => Promise.resolve({ providers: [], redirectUri: null }),
  getAdminCalendarOAuthProviders: () => Promise.resolve({ providers: [], redirectUri: null }),
} as unknown as IApiClient

const view: AccountSettingsView = {
  smtp: { host: 'smtp.example.org', port: 587, encryption: 'starttls', username: '', from: '' },
  mailBaseUrl: '',
  passkeyRpId: '',
  smtpPasswordSet: false,
  resolvedMailBaseUrl: null,
  allowedOrigins: ['https://notes.example.org'],
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ServerConfigSection', () => {
  it('keeps mail, sign-in and OAuth settings on separate tabs', async () => {
    routeFetch({ 'GET /api/v1/admin/account-settings': () => ({ body: view }) })
    const user = userEvent.setup()
    render(<ServerConfigSection apiClient={apiClient} />)

    expect(screen.getAllByRole('tab').map((tb) => tb.textContent)).toEqual([
      'Allgemein', 'Inhalte', 'Anmeldung', 'E-Mail', 'MCP und OAuth',
    ])

    await user.click(screen.getByRole('tab', { name: 'E-Mail' }))
    expect(await screen.findByLabelText('SMTP-Server')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Öffentliche Adresse für MCP-OAuth/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Gemeinsame Domain/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'MCP und OAuth' }))
    expect(await screen.findByLabelText(/Öffentliche Adresse für MCP-OAuth/)).toBeInTheDocument()
    expect(screen.queryByLabelText('SMTP-Server')).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Anmeldung' }))
    expect(await screen.findByLabelText(/Gemeinsame Domain/)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Anmeldung' })).toHaveAttribute('aria-selected', 'true')
  })

  it('moves between tabs with the arrow keys', async () => {
    routeFetch({ 'GET /api/v1/admin/account-settings': () => ({ body: view }) })
    const user = userEvent.setup()
    render(<ServerConfigSection apiClient={apiClient} />)

    screen.getByRole('tab', { name: 'Allgemein' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Inhalte' })).toHaveAttribute('aria-selected', 'true')
    await user.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'MCP und OAuth' })).toHaveAttribute('aria-selected', 'true')
  })
})
