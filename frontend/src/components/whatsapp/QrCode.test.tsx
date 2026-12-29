import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { QrCode } from './QrCode'

describe('QrCode', () => {
  it('draws an image with the label and dark modules as rects', () => {
    const { container } = render(<QrCode text="2@abcdef,xyz,123" label="Code zum Scannen" />)
    expect(screen.getByRole('img', { name: 'Code zum Scannen' })).toBeTruthy()
    // the white background plus at least the three finder patterns
    expect(container.querySelectorAll('rect').length).toBeGreaterThan(30)
  })

  it('draws another text differently', () => {
    const a = render(<QrCode text="aaaa" label="a" />).container.innerHTML
    const b = render(<QrCode text="bbbb" label="b" />).container.innerHTML
    expect(a).not.toBe(b)
  })

  it('has no axe violations', async () => {
    const { container } = render(<QrCode text="x" label="Code" />)
    expect(await axe(container)).toHaveNoViolations()
  })
})
