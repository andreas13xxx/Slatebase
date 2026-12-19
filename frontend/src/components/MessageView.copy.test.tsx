import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react'
import { MessageView } from './MessageView'
import { ChatContext, type ChatContextValue } from '../state/chatContext'
import { AppContext, type AppContextValue } from '../state/index'
import { AuthContext, type AuthContextValue } from '../state/authContext'
import { initialChatState } from '../state/chatState'
import { LONG_PRESS_MS } from '../hooks/useLongPress'

const showToast = vi.fn()
vi.mock('./ToastNotification', () => ({ showToast: (...args: unknown[]) => showToast(...args) }))

function renderView() {
  const chat = {
    state: {
      ...initialChatState,
      currentConversation: 'c1',
      messages: [{ id: 'm1', conversationId: 'c1', senderId: 'u2', content: 'Hallo Welt', timestamp: '2026-12-18T10:00:00Z' }],
    },
    dispatch: vi.fn(),
  } as ChatContextValue
  const app = { state: {}, dispatch: vi.fn(), apiClient: {} } as unknown as AppContextValue
  const auth = { authState: { user: { userId: 'u1' } }, authDispatch: vi.fn() } as unknown as AuthContextValue
  return render(
    <AuthContext.Provider value={auth}>
      <AppContext.Provider value={app}>
        <ChatContext.Provider value={chat}><MessageView /></ChatContext.Provider>
      </AppContext.Provider>
    </AuthContext.Provider>,
  )
}

describe('MessageView copy menu', () => {
  let writeText: ReturnType<typeof vi.fn>
  beforeEach(() => {
    showToast.mockClear()
    Element.prototype.scrollIntoView = vi.fn()
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })
  afterEach(() => { vi.useRealTimers() })

  it('copies the message text from the right-click menu', async () => {
    const { container } = renderView()
    fireEvent.contextMenu(container.querySelector('.message-content') as Element, { clientX: 5, clientY: 5 })
    fireEvent.click(within(screen.getByRole('menuitem')).getByRole('button'))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Hallo Welt'))
    expect(showToast).toHaveBeenCalledWith('success', expect.any(String))
  })

  it('opens the menu on a touch long-press', () => {
    vi.useFakeTimers()
    const { container, queryByRole } = renderView()
    fireEvent.pointerDown(container.querySelector('.message-content') as Element, { pointerType: 'touch', isPrimary: true, clientX: 4, clientY: 4 })
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS) })
    expect(queryByRole('menu')).not.toBeNull()
  })

  it('names the reason when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied by browser'))
    const { container } = renderView()
    fireEvent.contextMenu(container.querySelector('.message-content') as Element)
    fireEvent.click(within(screen.getByRole('menuitem')).getByRole('button'))
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('error', expect.stringContaining('denied by browser')))
  })
})
