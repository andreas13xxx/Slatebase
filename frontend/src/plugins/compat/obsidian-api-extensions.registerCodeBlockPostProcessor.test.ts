import { describe, it, expect, afterEach } from 'vitest'
import { MarkdownPreviewRenderer } from './obsidian-api-extensions'
import { hasCodeBlockProcessor, resetCodeBlockProcessors } from './code-block-processor-registry'

describe('MarkdownPreviewRenderer.registerCodeBlockPostProcessor', () => {
  afterEach(() => resetCodeBlockProcessors())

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
