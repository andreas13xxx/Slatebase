import { describe, expect, it } from 'vitest'
import { COMPANION_CREATURES, normalizeCompanionSettings } from './defaults'

describe('creatures', () => {
  it.each(COMPANION_CREATURES)('keeps the stored creature %s', (creature) => {
    expect(normalizeCompanionSettings({ creature }).creature).toBe(creature)
  })

  it('falls back to the cat for an unknown creature', () => {
    expect(normalizeCompanionSettings({ creature: 'dragon' }).creature).toBe('cat')
  })
})
