import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { OAuthAppSettings } from './OAuthAppSettings'

const APPS = [{ provider: 'google', clientId: 'id', secretSet: true, configured: true }]
const LABELS = { google: 'Google' }

describe('OAuthAppSettings', () => {
  it('has no accessibility violations, with and without a redirect address', async () => {
    const withRedirect = render(<OAuthAppSettings idPrefix="a" providerLabels={LABELS} apps={APPS} redirectUri="https://slate.example.invalid/cb" onSave={vi.fn()} />)
    expect(await axe(withRedirect.container)).toHaveNoViolations()
    withRedirect.unmount()
    const without = render(<OAuthAppSettings idPrefix="b" providerLabels={LABELS} apps={APPS} redirectUri={null} onSave={vi.fn()} />)
    expect(await axe(without.container)).toHaveNoViolations()
  }, 30_000)

  it('sends an empty secret as undefined and clears the drafts after saving', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<OAuthAppSettings idPrefix="c" providerLabels={LABELS} apps={APPS} redirectUri="https://slate.example.invalid/cb" onSave={onSave} />)
    fireEvent.change(screen.getByLabelText('Client-Secret'), { target: { value: 'typed' } })
    fireEvent.submit(screen.getByRole('form', { name: 'OAuth-App Google' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('google', 'id', 'typed'))
    await waitFor(() => expect(screen.getByLabelText('Client-Secret')).toHaveValue(''))
    fireEvent.submit(screen.getByRole('form', { name: 'OAuth-App Google' }))
    await waitFor(() => expect(onSave).toHaveBeenLastCalledWith('google', 'id', undefined))
  })
})
