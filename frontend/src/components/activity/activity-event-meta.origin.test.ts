import { describe, it, expect } from 'vitest'
import { originBadgeMeta } from './activity-event-meta'

describe('originBadgeMeta', () => {
  it('has no badge for web or a missing origin', () => {
    expect(originBadgeMeta(undefined)).toBeNull()
    expect(originBadgeMeta('web')).toBeNull()
  })

  it('has a badge for every integration origin, including OwnTracks', () => {
    for (const origin of ['mcp', 'git-sync', 'mail-import', 'timeline', 'owntracks'] as const) {
      expect(originBadgeMeta(origin)?.labelKey).toMatch(/^activity\.origin\./)
    }
    expect(originBadgeMeta('owntracks')?.labelKey).toBe('activity.origin.owntracks')
  })
})
