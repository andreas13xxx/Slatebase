import { describe, it, expect, afterEach } from 'vitest'
import { MarkdownPreviewRenderer, registerObsidianApiExtensions } from './obsidian-api-extensions'
import { hasCodeBlockProcessor, resetCodeBlockProcessors } from './code-block-processor-registry'

describe('MarkdownPreviewRenderer.registerCodeBlockPostProcessor', () => {
  afterEach(() => {
    MarkdownPreviewRenderer.unregisterCodeBlockPostProcessor('csv')
    resetCodeBlockProcessors()
  })

  it('registers a handler in the real registry', () => {
    MarkdownPreviewRenderer.registerCodeBlockPostProcessor('csv', () => {})
    expect(hasCodeBlockProcessor('csv')).toBe(true)
  })

  it('removes it again', () => {
    MarkdownPreviewRenderer.registerCodeBlockPostProcessor('csv', () => {})
    MarkdownPreviewRenderer.unregisterCodeBlockPostProcessor('csv')
    expect(hasCodeBlockProcessor('csv')).toBe(false)
  })
})

describe('loadPrism', () => {
  it('has the typescript grammar plugins extend', async () => {
    delete (window as unknown as { Prism?: unknown }).Prism
    const obs: Record<string, unknown> = {}
    ;(window as unknown as { obsidian?: unknown }).obsidian = obs
    registerObsidianApiExtensions()
    const loadPrism = obs['loadPrism'] as () => Promise<{ languages: Record<string, unknown> }>
    const prism = await loadPrism()
    expect(prism.languages['typescript']).toBeDefined()
  }, 30000)
})
