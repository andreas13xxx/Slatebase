import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { WhatsAppMessageMenu } from './WhatsAppMessageMenu'

function setup(extra: Partial<React.ComponentProps<typeof WhatsAppMessageMenu>> = {}) {
  const onAction = vi.fn()
  const view = render(
    <div className="whatsapp-message">
      <span>Hallo <a href="https://example.org">Link</a></span>
      <WhatsAppMessageMenu canSend importing={false} mediaLoadable loadingMedia={false} onAction={onAction} {...extra} />
      <input aria-label="Antwort" />
    </div>,
  )
  const button = screen.getByRole('button', { name: /^(Nachrichtenmenü|Message menu)$/ })
  return { ...view, button, onAction }
}

describe('WhatsAppMessageMenu', () => {
  it('has no axe violations with the menu open', async () => {
    const { button, baseElement } = setup()
    fireEvent.click(button)
    await screen.findByRole('menu')
    expect(await axe(baseElement, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  }, 30_000)

  it('runs "Medium laden" from the menu', async () => {
    const { button, onAction } = setup()
    fireEvent.click(button)
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('button', { name: /Medium laden|Load media/ }))
    expect(onAction).toHaveBeenCalledWith('loadMedia')
  })

  it('disables the menu entries while loading or importing', async () => {
    const { button } = setup({ canSend: false, loadingMedia: true, importing: true })
    fireEvent.click(button)
    const menu = await screen.findByRole('menu')
    // Removing a message from Slatebase needs no connection, the rest does (or is busy).
    for (const item of within(menu).getAllByRole('menuitem')) {
      if (/löschen|delete/i.test(item.textContent ?? '')) continue
      expect(item.getAttribute('aria-disabled')).toBe('true')
    }
  })

  it('closes on a click outside and leaves the focus where the user clicked', async () => {
    const { button } = setup()
    fireEvent.click(button)
    await screen.findByRole('menu')
    await new Promise((r) => setTimeout(r, 5))
    const input = screen.getByLabelText('Antwort')
    input.focus()
    fireEvent.mouseDown(input)
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(input)
  })

  it('closes when the button is clicked a second time, and does not reopen', async () => {
    const { button } = setup()
    fireEvent.click(button)
    await screen.findByRole('menu')
    await new Promise((r) => setTimeout(r, 5))
    fireEvent.mouseDown(button)
    fireEvent.click(button)
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(button)
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('opens on a right click on the message, but not on a link', async () => {
    const { container } = setup()
    const bubble = container.querySelector('.whatsapp-message')!
    fireEvent.contextMenu(screen.getByText('Link'))
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.contextMenu(bubble, { clientX: 40, clientY: 50 })
    expect(await screen.findByRole('menu')).toBeTruthy()
  })

  it('closes when the page scrolls', async () => {
    const { button } = setup()
    fireEvent.click(button)
    await screen.findByRole('menu')
    fireEvent.scroll(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})
