import { describe, expect, test } from 'vitest'
import { render } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { vi } from 'vitest'
import { AppProvider } from '../../state'
import { WhatsAppChatList } from './WhatsAppChatList'
import type { IApiClient, WhatsAppChatInfo } from '../../api'

const chat = (id: string, extra: Partial<WhatsAppChatInfo>): WhatsAppChatInfo => ({
  id, name: id, isGroup: false, lastTs: 1, count: 1, unread: 0, pinned: false, lastText: 'hi', lastKind: 'text', lastFromMe: false, ...extra,
})

function renderList() {
  const api = { fetchWhatsAppAvatar: vi.fn(async () => null) }
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <WhatsAppChatList
        chats={[chat('Anna', { unread: 2 }), chat('Familie', { isGroup: true, pinned: true })]}
        selected="Anna" importing={false}
        titleOf={(c) => c.name} previewOf={() => 'hi'} dayOf={() => 'heute'}
        onOpen={() => {}} onMarkRead={() => {}} onImport={() => {}}
      />
    </AppProvider>,
  )
}

describe('WhatsAppChatList accessibility', () => {
  test('no axe violations for the list', async () => {
    const { container } = renderList()
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)
})
