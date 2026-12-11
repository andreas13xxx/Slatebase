import { describe, it, expect, afterEach } from 'vitest'
import { getLinkSuggestManager, getPluginHeadingSuggestions } from './link-suggest-manager'

describe('link suggest manager', () => {
  const manager = getLinkSuggestManager()
  const original = manager.getHeadingSuggestions

  afterEach(() => {
    manager.getHeadingSuggestions = original
  })

  it('returns no extra headings without a patching plugin', async () => {
    expect(await getPluginHeadingSuggestions('a.md', 'b.canvas', '#')).toEqual([])
  })

  it('returns headings added by a patched manager and passes the source path', async () => {
    manager.getHeadingSuggestions = async function (this: typeof manager) {
      return [{ heading: `node-${this.getSourcePath()}` }]
    }
    expect(await getPluginHeadingSuggestions('a.md', 'b.canvas', '#')).toEqual(['node-a.md'])
  })

  it('ignores a failing plugin', async () => {
    manager.getHeadingSuggestions = async () => { throw new Error('boom') }
    expect(await getPluginHeadingSuggestions('a.md', 'b.canvas', '#')).toEqual([])
  })
})
