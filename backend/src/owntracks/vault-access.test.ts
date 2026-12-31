import { describe, expect, it } from 'vitest'
import { markdownPathsOf } from './vault-access.js'

describe('markdownPathsOf', () => {
  it('keeps notes, drops pin images and route files', () => {
    expect(markdownPathsOf(['A/pins/pin-1.svg', 'A/2026/03/x.md', 'A/2026/03/x.geojson', 'D/Note.MD'])).toEqual(['A/2026/03/x.md', 'D/Note.MD'])
  })
})
