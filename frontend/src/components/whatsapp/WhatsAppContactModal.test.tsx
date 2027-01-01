import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AppProvider } from '../../state'
import { WhatsAppContactModal } from './WhatsAppContactModal'
import { resetWhatsAppAvatars } from './avatar-cache'
import type { IApiClient, WhatsAppContactInfoData } from '../../api'

const CHAT = '4915112345678@s.whatsapp.net'
const CONTACT: WhatsAppContactInfoData = { id: CHAT, name: 'Anna', nameKind: 'book', isGroup: false, phone: '4915112345678', about: 'Bin im Urlaub' }

function renderModal(api: object, onClose = vi.fn()) {
  render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <WhatsAppContactModal chatId={CHAT} title="Anna" isGroup={false} onClose={onClose} />
    </AppProvider>,
  )
  return onClose
}

describe('WhatsAppContactModal', () => {
  beforeEach(() => { resetWhatsAppAvatars() })

  it('shows name with its source, number and about text', async () => {
    renderModal({ fetchWhatsAppAvatar: vi.fn(async () => null), getWhatsAppContact: vi.fn(async () => CONTACT) })
    expect(await screen.findByText('Bin im Urlaub')).toBeTruthy()
    expect(screen.getByText(/\+49 151 12345678/)).toBeTruthy()
    expect(screen.getByText(/Adressbuch|address book/)).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })

  it('says so when there is no about text', async () => {
    renderModal({ fetchWhatsAppAvatar: vi.fn(async () => null), getWhatsAppContact: vi.fn(async () => ({ ...CONTACT, about: null, nameKind: 'push' })) })
    expect(await screen.findByText(/Keine Info|No about text/)).toBeTruthy()
    expect(screen.getByText(/Selbst gewählter|Name the person chose/)).toBeTruthy()
  })

  it('shows the error and closes on the close button', async () => {
    const onClose = renderModal({ fetchWhatsAppAvatar: vi.fn(async () => null), getWhatsAppContact: vi.fn(async () => { throw new Error('boom') }) })
    expect(await screen.findByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Schließen|Close/ }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })
})
