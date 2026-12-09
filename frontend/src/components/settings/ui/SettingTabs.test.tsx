import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SettingTabs } from './SettingTabs'

const tabs = [
  { id: 'a', label: 'Eins', content: <p>Inhalt A</p> },
  { id: 'b', label: 'Zwei', content: <p>Inhalt B</p> },
  { id: 'c', label: 'Drei', content: <p>Inhalt C</p> },
]

describe('SettingTabs', () => {
  it('shows only the selected tab and switches on click', () => {
    render(<SettingTabs tabs={tabs} label="Gruppen" />)
    expect(screen.getByRole('tab', { name: 'Eins' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Inhalt A')).toBeInTheDocument()
    expect(screen.queryByText('Inhalt B')).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: 'Zwei' }))

    expect(screen.getByText('Inhalt B')).toBeInTheDocument()
    expect(screen.queryByText('Inhalt A')).toBeNull()
  })

  it('moves with arrow keys (wrapping) and Home/End, only the selected tab is tabbable', () => {
    render(<SettingTabs tabs={tabs} label="Gruppen" />)
    const list = screen.getByRole('tablist', { name: 'Gruppen' })
    expect(screen.getByRole('tab', { name: 'Zwei' })).toHaveAttribute('tabindex', '-1')

    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: 'Zwei' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(list, { key: 'End' })
    expect(screen.getByRole('tab', { name: 'Drei' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: 'Eins' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(screen.getByRole('tab', { name: 'Drei' })).toHaveAttribute('aria-selected', 'true')

    fireEvent.keyDown(list, { key: 'Home' })
    expect(screen.getByRole('tab', { name: 'Eins' })).toHaveAttribute('aria-selected', 'true')
  })

  it('can start on a given tab and links the panel to its tab', () => {
    render(<SettingTabs tabs={tabs} label="Gruppen" initialTabId="b" />)
    const panel = screen.getByRole('tabpanel')
    expect(panel).toHaveAccessibleName('Zwei')
    expect(screen.getByText('Inhalt B')).toBeInTheDocument()
  })
})
