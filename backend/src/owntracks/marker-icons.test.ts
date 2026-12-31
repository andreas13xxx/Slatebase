import { describe, expect, it } from 'vitest'
import { MAX_NUMBERED_PIN, pinType, withNumberedPins } from './marker-icons.js'

describe('pinType', () => {
  it('names a numbered type inside the range and the default pin outside it', () => {
    expect(pinType(1)).toBe('owntracks-1')
    expect(pinType(MAX_NUMBERED_PIN)).toBe(`owntracks-${MAX_NUMBERED_PIN}`)
    expect(pinType(0)).toBe('default')
    expect(pinType(MAX_NUMBERED_PIN + 1)).toBe('default')
  })
})

describe('withNumberedPins', () => {
  it('adds the pin types and keeps the rest of the settings', () => {
    const raw = JSON.stringify({ lat: 1, markerIcons: [{ type: 'mine', iconName: 'star' }] })
    const next = withNumberedPins(raw)
    expect(next).not.toBeNull()
    const data = JSON.parse(next ?? '{}') as { lat: number; markerIcons: Array<{ type: string; isImage?: boolean; imageUrl?: string }> }
    expect(data.lat).toBe(1)
    expect(data.markerIcons[0]).toEqual({ type: 'mine', iconName: 'star' })
    expect(data.markerIcons.filter((i) => i.type.startsWith('owntracks-'))).toHaveLength(MAX_NUMBERED_PIN)
    const one = data.markerIcons.find((i) => i.type === 'owntracks-1')
    expect(one?.isImage).toBe(true)
    expect(Buffer.from((one?.imageUrl ?? '').split(',')[1] ?? '', 'base64').toString()).toContain('>1</text>')
  })

  it('changes nothing when every type is there', () => {
    const once = withNumberedPins(null)
    expect(withNumberedPins(once)).toBeNull()
  })

  it('creates the settings from nothing and refuses a file that is not an object', () => {
    expect(withNumberedPins('')).not.toBeNull()
    expect(() => withNumberedPins('[1]')).toThrow()
    expect(() => withNumberedPins('{broken')).toThrow()
  })
})

describe('markdownPathsOf', () => {
  it('keeps notes, drops pin images and route files', async () => {
    const { markdownPathsOf } = await import('./vault-access.js')
    expect(markdownPathsOf(['A/pins/pin-1.svg', 'A/2026/03/x.md', 'A/2026/03/x.geojson', 'D/Note.MD'])).toEqual(['A/2026/03/x.md', 'D/Note.MD'])
  })
})
