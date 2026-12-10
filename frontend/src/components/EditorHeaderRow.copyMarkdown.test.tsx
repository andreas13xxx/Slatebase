import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PaneTreeProvider } from '../state/paneTreeContext'
import { EditorHeaderRow } from './EditorHeaderRow'

vi.mock('../state/navigationHistoryContext', () => ({
  useNavigationHistory: () => ({ goBack: vi.fn(), goForward: vi.fn(), canGoBack: false, canGoForward: false }),
}))

describe('EditorHeaderRow "Copy as Markdown"', () => {
  it('is the first entry of the more-options menu and disabled while no note is open', () => {
    render(
      <PaneTreeProvider>
        <EditorHeaderRow><span>pfad</span></EditorHeaderRow>
      </PaneTreeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /menü|menu/i }))
    const first = screen.getAllByRole('menuitem')[0]
    expect(first?.textContent).toMatch(/Als Markdown kopieren/)
    expect(first?.getAttribute('aria-disabled')).toBe('true')
  })
})
