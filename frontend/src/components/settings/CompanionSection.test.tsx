import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { CompanionSection } from './CompanionSection'
import { DEFAULT_COMPANION_SETTINGS } from '../../companion/defaults'
import { _reset, getVaultSettings, setActiveVault } from '../../state/vaultSettingsStore'

async function open(): Promise<void> {
  await act(async () => { await setActiveVault('vault-1') })
}

describe('CompanionSection', () => {
  beforeEach(() => { localStorage.clear() })
  afterEach(() => { _reset() })

  it('shows the defaults: on, called Slay', async () => {
    await open()
    render(<CompanionSection />)
    expect((screen.getByLabelText('Companion anzeigen') as HTMLInputElement).checked).toBe(true)
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Slay')
  })

  it('switches the creature, the size and a reminder at once', async () => {
    await open()
    render(<CompanionSection />)
    fireEvent.change(screen.getByLabelText('Wesen'), { target: { value: 'ghost' } })
    fireEvent.change(screen.getByLabelText('Größe'), { target: { value: 'large' } })
    fireEvent.click(screen.getByLabelText('Pausen-Erinnerung'))
    const { companion } = getVaultSettings()
    expect(companion.creature).toBe('ghost')
    expect(companion.size).toBe('large')
    expect(companion.reminders.break.enabled).toBe(false)
    // The siblings of a nested change stay intact.
    expect(companion.reminders.break.everyMinutes).toBe(50)
  })

  it('saves the name when the field is left, and falls back to Slay when it is emptied', async () => {
    await open()
    render(<CompanionSection />)
    const name = screen.getByLabelText('Name')
    fireEvent.change(name, { target: { value: 'Mimi' } })
    expect(getVaultSettings().companion.name).toBe('Slay')
    fireEvent.blur(name)
    expect(getVaultSettings().companion.name).toBe('Mimi')

    fireEvent.change(name, { target: { value: '   ' } })
    fireEvent.blur(name)
    expect(getVaultSettings().companion.name).toBe('Slay')
  })

  it('keeps a half-typed number out of the settings until it is committed', async () => {
    await open()
    render(<CompanionSection />)
    const every = screen.getByLabelText('Nach so vielen Minuten aktiver Arbeit')
    fireEvent.change(every, { target: { value: '3' } })
    expect(getVaultSettings().companion.reminders.break.everyMinutes).toBe(50)
    fireEvent.change(every, { target: { value: '25' } })
    fireEvent.blur(every)
    expect(getVaultSettings().companion.reminders.break.everyMinutes).toBe(25)
  })

  it('switches single exercises off and on again', async () => {
    await open()
    render(<CompanionSection />)
    const eyes = screen.getByLabelText('Blick 20 Sekunden in die Ferne richten (20-20-20-Regel).')
    fireEvent.click(eyes)
    expect(getVaultSettings().companion.reminders.stretch.disabledExercises).toEqual(['eyes'])
    fireEvent.click(eyes)
    expect(getVaultSettings().companion.reminders.stretch.disabledExercises).toEqual([])
  })

  it('disables the details while the companion is off', async () => {
    await open()
    render(<CompanionSection />)
    fireEvent.click(screen.getByLabelText('Companion anzeigen'))
    expect((screen.getByLabelText('Wesen') as HTMLSelectElement).disabled).toBe(true)
    expect((screen.getByLabelText('Name') as HTMLInputElement).disabled).toBe(true)
  })

  it('resets to the defaults', async () => {
    await open()
    render(<CompanionSection />)
    fireEvent.change(screen.getByLabelText('Wesen'), { target: { value: 'ghost' } })
    fireEvent.click(screen.getByRole('button', { name: 'Zurücksetzen' }))
    expect(getVaultSettings().companion).toEqual(DEFAULT_COMPANION_SETTINGS)
  })

  it('has no accessibility violations', async () => {
    await open()
    const { container } = render(<CompanionSection />)
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})
