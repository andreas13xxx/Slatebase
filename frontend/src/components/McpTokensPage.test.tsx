import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { IApiClient, McpTokenInfo } from '../api'
import { McpTokensPage } from './McpTokensPage'

function token(overrides: Partial<McpTokenInfo>): McpTokenInfo {
  return {
    tokenId: 't1',
    name: 'Token',
    createdAt: '2026-01-01T00:00:00.000Z',
    expiresAt: '2027-01-01T00:00:00.000Z',
    lastUsedAt: null,
    status: 'active',
    maskedToken: '****...abcd',
    ...overrides,
  }
}

function createApi(tokens: McpTokenInfo[]) {
  const listMcpTokens = vi.fn().mockResolvedValue(tokens)
  const purgeRevokedMcpTokens = vi.fn().mockResolvedValue({ removed: 1 })
  const api = {
    listMcpTokens,
    purgeRevokedMcpTokens,
    getCsrfToken: () => 'csrf',
  } as unknown as IApiClient
  return { api, listMcpTokens, purgeRevokedMcpTokens }
}

describe('McpTokensPage — remove revoked tokens', () => {
  it('hides the button when no token is revoked', async () => {
    const { api } = createApi([token({})])
    render(<McpTokensPage apiClient={api} />)
    await screen.findByText('Token')
    expect(screen.queryByRole('button', { name: 'Widerrufene entfernen' })).toBeNull()
  })

  it('removes revoked tokens after confirmation and reloads the list', async () => {
    const { api, listMcpTokens, purgeRevokedMcpTokens } = createApi([
      token({ tokenId: 'a', name: 'Aktiv' }),
      token({ tokenId: 'b', name: 'Alt', status: 'revoked' }),
    ])
    const user = userEvent.setup()
    render(<McpTokensPage apiClient={api} />)

    await user.click(await screen.findByRole('button', { name: 'Widerrufene entfernen' }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(
      Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Widerrufene entfernen')!,
    )

    await waitFor(() => expect(purgeRevokedMcpTokens).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(listMcpTokens).toHaveBeenCalledTimes(2))
  })
})
