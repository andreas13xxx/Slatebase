import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act } from '@testing-library/react'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'
import { BasesCardsView } from './BasesCardsView'
import { LONG_PRESS_MS } from '../../hooks/useLongPress'

const doc: BaseDocument = { views: [] }
const rows: BaseRow[] = [{ path: 'a.md', fileName: 'a', values: {} }]

describe('BasesCardsView touch long-press', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('opens the card menu when a card is held and does not open the note', () => {
    const onOpen = vi.fn()
    const { container, queryByRole } = render(
      <BasesCardsView doc={doc} view={{ type: 'cards' }} rows={rows} vaultId="v" onOpenNote={onOpen} />,
    )
    const card = container.querySelector('.bases-cards__card') as Element
    fireEvent.pointerDown(card, { pointerType: 'touch', isPrimary: true, clientX: 4, clientY: 4 })
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS) })
    fireEvent.pointerUp(card)
    fireEvent.click(card)
    expect(queryByRole('menu')).not.toBeNull()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('ignores a mouse press', () => {
    const { container, queryByRole } = render(
      <BasesCardsView doc={doc} view={{ type: 'cards' }} rows={rows} vaultId="v" onOpenNote={() => {}} />,
    )
    fireEvent.pointerDown(container.querySelector('.bases-cards__card') as Element, { pointerType: 'mouse', isPrimary: true })
    act(() => { vi.advanceTimersByTime(LONG_PRESS_MS) })
    expect(queryByRole('menu')).toBeNull()
  })
})
