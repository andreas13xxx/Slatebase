import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { WhatsAppReactionBar } from './WhatsAppReactionBar'
import { WhatsAppReactions } from './WhatsAppReactions'

describe('WhatsAppReactions', () => {
  it('shows one chip per emoji with the count, the names in the title, and the own one highlighted', async () => {
    const { container } = render(<WhatsAppReactions reactions={[{ sender: 'a', emoji: '👍', ts: 1 }, { sender: 'b', emoji: '👍', ts: 2 }, { sender: 'me', emoji: '❤️', ts: 3 }]} nameOf={(s) => (s === 'a' ? 'Anna' : 'Ben')} />)
    const chips = screen.getAllByRole('listitem')
    expect(chips).toHaveLength(2)
    expect(chips[0]?.querySelector('[aria-hidden]')?.textContent).toBe('👍 2')
    expect(chips[0]?.getAttribute('title')).toBe('Anna, Ben')
    expect(chips[0]?.textContent).toContain('Anna, Ben')
    expect(chips[1]?.className).toContain('whatsapp-reaction--mine')
    expect(chips[1]?.getAttribute('title')).toMatch(/Du|You/)
    expect(await axe(container, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  })

  it('renders nothing without reactions', () => {
    const { container } = render(<WhatsAppReactions reactions={undefined} nameOf={() => ''} />)
    expect(container.firstChild).toBeNull()
  })
})

describe('WhatsAppReactionBar', () => {
  it('sends the clicked emoji, and the empty text for the one already used', () => {
    const onReact = vi.fn()
    render(<WhatsAppReactionBar own="👍" canSend onReact={onReact} />)
    fireEvent.click(screen.getByRole('button', { name: '❤️' }))
    expect(onReact).toHaveBeenLastCalledWith('❤️')
    const own = screen.getByRole('button', { name: '👍' })
    expect(own.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(own)
    expect(onReact).toHaveBeenLastCalledWith('')
  })

  it('opens the emoji panel from "more" and sends a pick from it', () => {
    const onReact = vi.fn()
    render(<WhatsAppReactionBar own={undefined} canSend onReact={onReact} />)
    fireEvent.click(screen.getByRole('button', { name: /Mehr Emojis|More emojis/ }))
    const panel = screen.getByRole('group', { name: /^(Emojis)$/ })
    fireEvent.click(panel.querySelector('button')!)
    expect(onReact).toHaveBeenCalledTimes(1)
  })

  it('is disabled with the reason when the phone is not connected', async () => {
    const onReact = vi.fn()
    const { container } = render(<WhatsAppReactionBar own={undefined} canSend={false} onReact={onReact} />)
    for (const b of screen.getAllByRole('button')) expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText(/nur, solange das Telefon verbunden ist|only react while the phone is connected/)).toBeTruthy()
    expect(await axe(container, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  })

  it('has no axe violations with the panel open', async () => {
    const { container } = render(<WhatsAppReactionBar own="👍" canSend onReact={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: /Mehr Emojis|More emojis/ }))
    expect(await axe(container, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  }, 30_000)
})
