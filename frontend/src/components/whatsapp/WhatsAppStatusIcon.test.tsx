import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { WhatsAppStatusIcon } from './WhatsAppStatusIcon'
import { statusView } from './message-status'

describe('statusView', () => {
  it('maps each state to a symbol and a tone, and nothing for an unknown one', () => {
    expect(statusView('pending')?.symbol).toBe('clock')
    expect(statusView('sent')?.symbol).toBe('check')
    expect(statusView('delivered')?.symbol).toBe('check-check')
    expect(statusView('read')?.tone).toBe('read')
    expect(statusView('played')?.tone).toBe('played')
    expect(statusView('error')?.symbol).toBe('alert')
    expect(statusView(undefined)).toBeNull()
  })
})

describe('WhatsAppStatusIcon', () => {
  it.each([
    ['pending', 'Wird gesendet', 'whatsapp-status--pending'],
    ['sent', 'Gesendet', 'whatsapp-status--sent'],
    ['delivered', 'Zugestellt', 'whatsapp-status--delivered'],
    ['read', 'Gelesen', 'whatsapp-status--read'],
    ['played', 'Abgespielt', 'whatsapp-status--played'],
  ] as const)('shows %s in words as tooltip and accessible name', (status, words, cls) => {
    render(<WhatsAppStatusIcon status={status} />)
    const icon = screen.getByRole('img', { name: words })
    expect(icon.getAttribute('title')).toBe(words)
    expect(icon.className).toContain(cls)
  })

  it('names the reason of an error, and a fallback when there is none', () => {
    const { rerender } = render(<WhatsAppStatusIcon status="error" error="no route" />)
    expect(screen.getByRole('img').getAttribute('title')).toBe('Nicht zugestellt: no route')
    rerender(<WhatsAppStatusIcon status="error" error="not_delivered" />)
    expect(screen.getByRole('img').getAttribute('title')).toBe('Nicht zugestellt: WhatsApp hat keinen Grund genannt')
  })

  it('draws read and played bolder than delivered, so colour is not the only difference', () => {
    const stroke = (status: 'delivered' | 'read' | 'played') => {
      const { container, unmount } = render(<WhatsAppStatusIcon status={status} />)
      const value = container.querySelector('svg')?.getAttribute('stroke-width')
      unmount()
      return value
    }
    expect(stroke('delivered')).toBe('2')
    expect(stroke('read')).toBe('3')
    expect(stroke('played')).toBe('3')
  })

  it('shows nothing when the state is not known', () => {
    const { container } = render(<WhatsAppStatusIcon status={undefined} />)
    expect(container.firstChild).toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = render(<div>{(['pending', 'sent', 'delivered', 'read', 'played', 'error'] as const).map((s) => <WhatsAppStatusIcon key={s} status={s} />)}</div>)
    expect(await axe(container, { rules: { region: { enabled: false } } })).toHaveNoViolations()
  }, 30_000)
})
