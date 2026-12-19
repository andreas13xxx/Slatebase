import { describe, it, expect } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { WorkspaceLeaf } from './view-registry'

installObsidianGlobals()
type Obs = {
  addIcon(id: string, svg: string): void
  removeIcon(id: string): void
  getIcon(id: string): SVGSVGElement | null
  getIconIds(): string[]
  MarkdownView: new (leaf: unknown) => { getState(): Record<string, unknown> }
}
const obs = (): Obs => window.obsidian as unknown as Obs

describe('getIcon() for every id getIconIds() lists', () => {
  it('returns an element for a bare-markup addIcon() icon (Obsidian accepts inner markup)', () => {
    obs().addIcon('r2c-bare', '<path d="M1 1L50 50"/>')
    expect(obs().getIconIds()).toContain('r2c-bare')
    const el = obs().getIcon('r2c-bare')
    expect(el).not.toBeNull()
    expect(el?.classList.contains('svg-icon')).toBe(true)
    expect(el?.querySelector('path')).not.toBeNull()
    obs().removeIcon('r2c-bare')
  })

  it('returns an element for a full <svg> addIcon() icon', () => {
    obs().addIcon('r2c-full', '<svg viewBox="0 0 24 24"><circle cx="5" cy="5" r="3"/></svg>')
    expect(obs().getIcon('r2c-full')?.querySelector('circle')).not.toBeNull()
    obs().removeIcon('r2c-full')
  })

  it('never returns null for a listed custom id whose markup is unusable', () => {
    obs().addIcon('r2c-empty', '<script>x</script>')
    expect(obs().getIconIds()).toContain('r2c-empty')
    expect(obs().getIcon('r2c-empty')).not.toBeNull()
    obs().removeIcon('r2c-empty')
  })

  it('resolves every id after Iconize-style stripping of "lucide-"', () => {
    for (const id of obs().getIconIds().slice(0, 300)) {
      expect(obs().getIcon(id.replace(/^lucide-/, '')), id).not.toBeNull()
    }
  })
})

describe('getViewState() shape', () => {
  it('a markdown leaf has state {file, mode, source} (Banners reads state.mode)', () => {
    const view = new (obs().MarkdownView)({}) as unknown as Record<string, unknown> & { getState(): Record<string, unknown> }
    const leaf = new WorkspaceLeaf()
    ;(leaf as unknown as { view: unknown }).view = Object.assign(view, { getViewType: () => 'markdown' })
    const vs = leaf.getViewState()
    expect(vs.type).toBe('markdown')
    expect(typeof vs.state.mode).toBe('string')
    expect(vs.state).toHaveProperty('source')
    expect(vs.state).toHaveProperty('file')
  })

  it('an empty leaf still has an empty state object', () => {
    expect(new WorkspaceLeaf().getViewState()).toEqual({ type: '', state: {} })
  })
})
