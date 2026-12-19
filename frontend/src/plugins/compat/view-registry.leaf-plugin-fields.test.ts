/**
 * Fields plugins attach to leaves (Vertical Tabs `guessedCreationTime`, Open Tab Settings
 * `openTabSettings`, make-md `isFlowBlock`) are not Obsidian API: unset they read
 * `undefined`, and reading them records no API gap.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { WorkspaceLeaf } from './view-registry'
import { clearApiGaps, getApiGaps } from './api-gap-registry'

afterEach(() => {
  clearApiGaps()
  vi.restoreAllMocks()
})

describe('plugin-owned leaf fields', () => {
  it.each(['guessedCreationTime', 'openTabSettings', 'isFlowBlock'])(
    '%s reads undefined without a gap warning and keeps what a plugin assigns',
    (field) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const leaf = WorkspaceLeaf.wrapWithProxy(new WorkspaceLeaf({}))
      expect(leaf[field]).toBeUndefined()
      // plugin pattern: `{ ...leaf.openTabSettings, isPreview: true }`
      leaf[field] = { isPreview: true }
      expect(leaf[field]).toEqual({ isPreview: true })
      expect(warn).not.toHaveBeenCalled()
      expect(getApiGaps().some((g) => g.property === field)).toBe(false)
    },
  )

  it('still reports a genuinely missing leaf method', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const leaf = WorkspaceLeaf.wrapWithProxy(new WorkspaceLeaf({}))
    void leaf['notAnObsidianMethod']
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
