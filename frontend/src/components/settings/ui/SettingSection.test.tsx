import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { SettingSection } from './SettingSection'

describe('SettingSection (collapsible)', () => {
  it('hides the whole body, not just its first line, when folded', () => {
    render(
      <SettingSection title="Gruppe" description="Beschreibung" collapsible>
        <p>Zeile 1</p>
        <p>Zeile 2</p>
      </SettingSection>,
    )
    const toggle = screen.getByRole('button', { name: 'Gruppe' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(toggle)

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const body = screen.getByText('Zeile 1').parentElement
    expect(body).toHaveAttribute('hidden')
    expect(screen.queryByText('Beschreibung')).toBeNull()
    expect(screen.getByText('Zeile 2')).not.toBeVisible()

    fireEvent.click(toggle)
    expect(screen.getByText('Zeile 2')).toBeVisible()
  })

  it('can start folded', () => {
    render(
      <SettingSection title="Gruppe" collapsible defaultOpen={false}>
        <p>Inhalt</p>
      </SettingSection>,
    )
    expect(screen.getByRole('button', { name: 'Gruppe' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Inhalt')).not.toBeVisible()
  })

  it('stays unfolded while forceOpen is set and folds again afterwards', () => {
    const { rerender } = render(
      <SettingSection title="Gruppe" collapsible defaultOpen={false} forceOpen>
        <p>Inhalt</p>
      </SettingSection>,
    )
    expect(screen.getByRole('button', { name: 'Gruppe' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Inhalt')).toBeVisible()

    rerender(
      <SettingSection title="Gruppe" collapsible defaultOpen={false}>
        <p>Inhalt</p>
      </SettingSection>,
    )
    expect(screen.getByRole('button', { name: 'Gruppe' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('is not foldable without the collapsible prop', () => {
    render(
      <SettingSection title="Gruppe">
        <p>Inhalt</p>
      </SettingSection>,
    )
    expect(screen.queryByRole('button', { name: 'Gruppe' })).toBeNull()
  })
})
