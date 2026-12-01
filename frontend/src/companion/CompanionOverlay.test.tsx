import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, fireEvent } from '@testing-library/react'
import { axe } from 'vitest-axe'
import type { IApiClient } from '../api'
import { CompanionOverlay } from './CompanionOverlay'
import { CompanionBubble } from './CompanionBubble'
import { notifyCompanion } from './companionBridge'
import { _reset, setActiveVault, updateVaultSettings } from '../state/vaultSettingsStore'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'

vi.mock('../state', () => ({
  useAppContext: () => ({ state: { vaultTrees: {} }, dispatch: vi.fn(), apiClient: null }),
}))
vi.mock('../state/tabContext', () => ({
  useTabContext: () => ({ tabState: { activeTabId: null } }),
}))

const apiClient = {} as unknown as IApiClient

function mount() {
  return render(<CompanionOverlay vaultId="vault-1" apiClient={apiClient} onOpenDailyNote={vi.fn()} />)
}

describe('CompanionOverlay', () => {
  beforeEach(async () => {
    localStorage.clear()
    await act(async () => { await setActiveVault('vault-1') })
  })
  afterEach(() => {
    _reset()
  })

  it('draws the creature in a click-through layer', () => {
    const { container } = mount()
    const layer = container.querySelector('.companion-layer')
    expect(layer).not.toBeNull()
    const creature = container.querySelector('.companion-creature')
    expect(creature?.getAttribute('data-state')).toBe('idle')
    // Hands over the pointer only while resting; the layer itself never takes input (CSS).
    expect(creature?.getAttribute('data-interactive')).toBe('true')
  })

  it('names the creature in its tooltip', () => {
    const { container } = mount()
    expect(container.querySelector('.companion-creature')?.getAttribute('title')).toBe('Slay')
  })

  it('renders nothing when the companion is switched off for this vault', () => {
    updateVaultSettings({ companion: { ...DEFAULT_COMPANION_SETTINGS, enabled: false } })
    const { container } = mount()
    expect(container.querySelector('.companion-layer')).toBeNull()
  })

  it('draws the chosen creature', () => {
    updateVaultSettings({ companion: { ...DEFAULT_COMPANION_SETTINGS, creature: 'ghost' } })
    const { container } = mount()
    expect(container.querySelector('.companion-sprite--ghost')).not.toBeNull()
  })

  it('hides the drawing from assistive technology', () => {
    const { container } = mount()
    expect(container.querySelector('.companion-sprite')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('reacts to a saved note announced through the bridge', () => {
    const { container } = mount()
    act(() => { notifyCompanion('noteSaved') })
    expect(container.querySelector('.companion-creature')?.getAttribute('data-state')).toBe('happy')
  })

  it('shrinks while the user types', () => {
    const { container } = mount()
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })) })
    const inner = container.querySelector<HTMLElement>('.companion-inner')
    expect(inner?.style.transform).toContain('scale(0.6)')
  })

  it('stops listening when it unmounts', () => {
    const { container, unmount } = mount()
    unmount()
    act(() => { notifyCompanion('noteSaved') })
    expect(container.querySelector('.companion-creature')).toBeNull()
  })

  it('has no accessibility violations', async () => {
    const { container } = mount()
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})

describe('CompanionBubble', () => {
  it('shows the text and answers by button and by Escape', async () => {
    const onAnswer = vi.fn()
    const { container } = render(
      <CompanionBubble
        bubble={{ id: 1, kind: 'break', actions: ['done', 'snooze', 'offToday'] }}
        name="Slay"
        vertical="above"
        horizontal="end"
        onAnswer={onAnswer}
      />,
    )
    expect(screen.getByText(/Pause/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Erledigt' }))
    expect(onAnswer).toHaveBeenLastCalledWith('done')
    fireEvent.keyDown(screen.getByRole('group'), { key: 'Escape' })
    expect(onAnswer).toHaveBeenLastCalledWith('snooze')
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)

  it('suggests the exercise in a stretch reminder', () => {
    render(
      <CompanionBubble
        bubble={{ id: 2, kind: 'stretch', exerciseId: 'water', actions: ['done'] }}
        name="Slay"
        vertical="below"
        horizontal="start"
        onAnswer={vi.fn()}
      />,
    )
    expect(screen.getByText(/Glas Wasser/)).toBeTruthy()
  })

  it('offers to open the daily note', () => {
    const onAnswer = vi.fn()
    render(
      <CompanionBubble
        bubble={{ id: 3, kind: 'daily', actions: ['open', 'snooze', 'offToday'] }}
        name="Slay"
        vertical="above"
        horizontal="start"
        onAnswer={onAnswer}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Öffnen' }))
    expect(onAnswer).toHaveBeenCalledWith('open')
  })
})
