import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import type { IApiClient } from '../api'
import { CompanionOverlay } from './CompanionOverlay'
import { CompanionSprite } from './CompanionSprite'
import { CompanionThought } from './CompanionThought'
import { buildCompanionMenu } from './companionMenu'
import { notifyCompanion } from './companionBridge'
import { thoughtKey } from './thoughts'
import { STROKE_DISTANCE_PX } from './companionController'
import { _reset, setActiveVault, updateVaultSettings } from '../state/vaultSettingsStore'
import { DEFAULT_COMPANION_SETTINGS } from './defaults'
import { translateNow } from '../i18n'

vi.mock('../state', () => ({
  useAppContext: () => ({ state: { vaultTrees: {} }, dispatch: vi.fn(), apiClient: null }),
}))
vi.mock('../state/tabContext', () => ({
  useTabContext: () => ({ tabState: { activeTabId: null } }),
}))

const apiClient = {} as unknown as IApiClient

function mount() {
  return render(<CompanionOverlay vaultId="vault-1" apiClient={apiClient} onOpenDailyNote={vi.fn()} onOpenNote={vi.fn()} />)
}

function creatureOf(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>('.companion-creature')
  if (el === null) throw new Error('no creature')
  return el
}

describe('buildCompanionMenu', () => {
  const t = translateNow
  const idle = { careEnabled: true, feedCooldownMs: 0, focus: null }

  it('offers feeding, petting, focus and switching off', () => {
    const items = buildCompanionMenu(idle, t)
    expect(items.filter((i) => i.separator !== true).map((i) => i.id)).toEqual(['feed', 'pet', 'focus', 'off'])
    expect(items.find((i) => i.id === 'feed')?.disabled).toBe(false)
  })

  it('disables feeding during the cooldown and says when it works again', () => {
    const feed = buildCompanionMenu({ ...idle, feedCooldownMs: 4 * 60_000 + 1 }, t).find((i) => i.id === 'feed')
    expect(feed?.disabled).toBe(true)
    expect(feed?.label).toContain('5')
  })

  it('shows the running focus phase and offers to end it', () => {
    const items = buildCompanionMenu({ ...idle, focus: { phase: 'work', remainingMs: 12 * 60_000 } }, t)
    expect(items.find((i) => i.id === 'focus-info')).toMatchObject({ disabled: true })
    expect(items.find((i) => i.id === 'focus-info')?.label).toContain('12')
    expect(items.find((i) => i.id === 'focus')?.label).toBe(t('companion.menu.focusStop'))
    const pause = buildCompanionMenu({ ...idle, focus: { phase: 'break', remainingMs: 1000 } }, t)
    expect(pause.find((i) => i.id === 'focus-info')?.label).toBe(t('companion.menu.focusBreak', { minutes: '1' }))
  })

  it('leaves out feeding and petting when care is off', () => {
    const ids = buildCompanionMenu({ ...idle, careEnabled: false }, t).map((i) => i.id)
    expect(ids).not.toContain('feed')
    expect(ids).not.toContain('pet')
    expect(ids).toContain('focus')
  })
})

describe('CompanionThought', () => {
  it('is a polite status message without buttons, and has no accessibility violations', async () => {
    const { container } = render(
      <CompanionThought thought={{ id: 1, kind: 'fed', variant: 0 }} name="Slay" vertical="above" horizontal="end" />,
    )
    const status = screen.getByRole('status')
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toContain(translateNow(thoughtKey('fed', 0)))
    expect(status.textContent).toContain('Slay')
    expect(container.querySelector('button')).toBeNull()
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)

  it('has three distinct texts per kind', () => {
    for (const kind of ['hungry', 'purr', 'dream', 'fed', 'full', 'focusStart', 'focusEnd'] as const) {
      const texts = new Set([0, 1, 2].map((v) => translateNow(thoughtKey(kind, v))))
      expect(texts.size).toBe(3)
    }
  })
})

describe('CompanionSprite profile views', () => {
  it.each(['cat', 'ghost', 'dog', 'owl', 'axolotl'])('draws %s in profile while walking, playing and toying', (creature) => {
    for (const state of ['walk', 'play', 'toy'] as const) {
      const { container, unmount } = render(<CompanionSprite creature={creature} state={state} facing="right" />)
      const svg = container.querySelector('svg')
      expect(svg?.getAttribute('data-view')).toBe('side')
      expect(svg?.getAttribute('data-facing')).toBe('right')
      unmount()
    }
  })

  it.each(['ghost', 'dog', 'owl', 'axolotl'])('draws %s from the front when resting', (creature) => {
    const { container } = render(<CompanionSprite creature={creature} state="idle" facing="left" />)
    expect(container.querySelector('svg')?.getAttribute('data-view')).toBe('front')
  })

  it.each(['cat', 'dog', 'owl', 'axolotl', 'ghost'])('draws %s curled up when asleep, with closed eyes', (creature) => {
    const { container } = render(<CompanionSprite creature={creature} state="sleep" facing="left" />)
    expect(container.querySelector('svg')?.getAttribute('data-view')).toBe('curled')
    expect(container.querySelector('.companion-eyes--closed')).not.toBeNull()
    expect(container.querySelector('.companion-eye')).toBeNull()
  })
  it('swings the legs of the dog, owl and axolotl in profile', () => {
    for (const creature of ['dog', 'owl', 'axolotl']) {
      const { container, unmount } = render(<CompanionSprite creature={creature} state="walk" facing="left" />)
      expect(container.querySelectorAll('.companion-leg--a').length).toBeGreaterThan(0)
      expect(container.querySelectorAll('.companion-leg--b').length).toBeGreaterThan(0)
      unmount()
    }
  })

  it('still draws a vault creature as a picture only', () => {
    const { container } = render(<CompanionSprite creature="custom-1" state="walk" facing="left" customSrc="data:image/png;base64,AAAA" />)
    expect(container.querySelector('img')).not.toBeNull()
    expect(container.querySelector('svg')).toBeNull()
  })
})

describe('CompanionOverlay care menu', () => {
  beforeEach(async () => {
    localStorage.clear()
    await act(async () => { await setActiveVault('vault-1') })
  })
  afterEach(() => {
    _reset()
  })

  it('opens the menu on right click and claims the event', () => {
    const { container } = mount()
    const notPrevented = fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    expect(notPrevented).toBe(false)
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent)).toEqual(
      expect.arrayContaining([translateNow('companion.menu.feed'), translateNow('companion.menu.pet'), translateNow('companion.menu.off')]),
    )
  })

  it('feeds from the menu and shows the reaction as a thought, then explains the cooldown', () => {
    const { container } = mount()
    fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    fireEvent.click(screen.getByText(translateNow('companion.menu.feed')))
    expect(container.querySelector('.companion-thought')?.getAttribute('data-kind')).toBe('fed')
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => { notifyCompanion('menu') })
    const wait = screen.getByText(/Füttern \(wieder in/)
    expect(wait.closest('[role="menuitem"]')?.getAttribute('aria-disabled')).toBe('true')
  })

  it('pets from the menu', () => {
    const { container } = mount()
    fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    fireEvent.click(screen.getByText(translateNow('companion.menu.pet')))
    expect(container.querySelector('.companion-thought')?.getAttribute('data-kind')).toBe('purr')
  })

  it('starts and ends a focus session from the menu, with a badge while it runs', () => {
    const { container } = mount()
    fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    fireEvent.click(screen.getByText(translateNow('companion.menu.focusStart')))
    expect(container.querySelector('.companion-focus-badge')?.textContent).toBe(translateNow('companion.focusBadge.work'))
    act(() => { notifyCompanion('menu') })
    expect(screen.getByText(/Fokus läuft \(Arbeit\)/)).toBeTruthy()
    fireEvent.click(screen.getByText(translateNow('companion.menu.focusStop')))
    expect(container.querySelector('.companion-focus-badge')).toBeNull()
  })

  it('switches the companion off from the menu', () => {
    const { container } = mount()
    fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    fireEvent.click(screen.getByText(translateNow('companion.menu.off')))
    expect(container.querySelector('.companion-layer')).toBeNull()
  })

  it('offers no feeding or petting when care is off', () => {
    updateVaultSettings({ companion: { ...DEFAULT_COMPANION_SETTINGS, care: { enabled: false } } })
    const { container } = mount()
    fireEvent.contextMenu(creatureOf(container), { clientX: 40, clientY: 40 })
    expect(screen.queryByText(translateNow('companion.menu.feed'))).toBeNull()
    expect(screen.getByText(translateNow('companion.menu.focusStart'))).toBeTruthy()
  })

  it('opens the menu for the palette command, the keyboard way', () => {
    mount()
    act(() => { notifyCompanion('menu') })
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('pets for the palette command', () => {
    const { container } = mount()
    act(() => { notifyCompanion('pet') })
    expect(container.querySelector('.companion-thought')?.getAttribute('data-kind')).toBe('purr')
  })

  it('purrs when the pointer strokes the resting creature', () => {
    document.elementFromPoint = () => null
    // The same moves reach the window: a creature that follows the pointer may start to play (randomly) and stop being strokable.
    updateVaultSettings({ companion: { ...DEFAULT_COMPANION_SETTINGS, followPointer: false } })
    const { container } = mount()
    const creature = creatureOf(container)
    const move = (x: number) => {
      act(() => { creature.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 10 })) })
    }
    move(0)
    move(STROKE_DISTANCE_PX / 2)
    expect(container.querySelector('.companion-thought')).toBeNull()
    move(STROKE_DISTANCE_PX + 10)
    expect(container.querySelector('.companion-thought')?.getAttribute('data-kind')).toBe('purr')
  })

  it('shows the thought without taking mouse input or focus', () => {
    const { container } = mount()
    act(() => { notifyCompanion('feed') })
    const thought = container.querySelector<HTMLElement>('.companion-thought')
    expect(thought).not.toBeNull()
    expect(thought?.getAttribute('role')).toBe('status')
    expect(thought?.querySelector('button, a, input, [tabindex]')).toBeNull()
  })
})
