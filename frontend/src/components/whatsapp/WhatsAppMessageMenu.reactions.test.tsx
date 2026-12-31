import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { WhatsAppMessageMenu } from './WhatsAppMessageMenu'

function setup(extra: Partial<React.ComponentProps<typeof WhatsAppMessageMenu>> = {}) {
  const onReact = vi.fn()
  const view = render(
    <div className="whatsapp-message">
      <WhatsAppMessageMenu canSend importing={false} mediaLoadable={false} loadingMedia={false} onAction={() => {}} onReact={onReact} {...extra} />
    </div>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ }))
  return { ...view, onReact }
}

describe('WhatsAppMessageMenu reaction bar', () => {
  it('shows the bar above the entries, reacts and closes the menu', async () => {
    const { onReact } = setup({ ownReaction: '❤️' })
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: '😂' }))
    expect(onReact).toHaveBeenCalledWith('😂')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('sends the empty text when the own emoji is clicked again', async () => {
    const { onReact } = setup({ ownReaction: '❤️' })
    await screen.findByRole('menu')
    fireEvent.click(screen.getByRole('button', { name: '❤️' }))
    expect(onReact).toHaveBeenCalledWith('')
  })

  it('keeps Enter on a bar button from running the focused menu entry', async () => {
    const onAction = vi.fn()
    setup({ onAction })
    await screen.findByRole('menu')
    const button = screen.getByRole('button', { name: '👍' })
    button.focus()
    fireEvent.keyDown(button, { key: 'Enter' })
    expect(onAction).not.toHaveBeenCalled()
  })

  it('has no axe violations', async () => {
    const { baseElement } = setup({ ownReaction: '👍' })
    await screen.findByRole('menu')
    expect(await axe(baseElement, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  }, 30_000)
})
