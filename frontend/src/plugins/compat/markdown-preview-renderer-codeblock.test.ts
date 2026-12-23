import { describe, it, expect } from 'vitest'
import { MarkdownPreviewRenderer, unregisterCodeBlockPostProcessorsForPlugin } from './obsidian-api-extensions'
import { hasCodeBlockProcessor } from './code-block-processor-registry'

describe('MarkdownPreviewRenderer.registerCodeBlockPostProcessor', () => {
  it('registers a language, throws on a duplicate like Obsidian, and unregisters', () => {
    const handler = (): void => {}
    MarkdownPreviewRenderer.registerCodeBlockPostProcessor('zzlang', handler)
    expect(hasCodeBlockProcessor('zzlang')).toBe(true)
    expect(() => MarkdownPreviewRenderer.registerCodeBlockPostProcessor('zzlang', handler)).toThrow(
      'Code block postprocessor for language zzlang is already registered',
    )
    MarkdownPreviewRenderer.unregisterCodeBlockPostProcessor('zzlang')
    expect(hasCodeBlockProcessor('zzlang')).toBe(false)
    MarkdownPreviewRenderer.registerCodeBlockPostProcessor('zzlang', handler)
    MarkdownPreviewRenderer.unregisterCodeBlockPostProcessor('zzlang')
  })

  it('frees the language when its plugin unloads', () => {
    const handler = (): void => {}
    MarkdownPreviewRenderer.registerCodeBlockPostProcessor('yylang', handler)
    unregisterCodeBlockPostProcessorsForPlugin('unknown')
    expect(() => MarkdownPreviewRenderer.registerCodeBlockPostProcessor('yylang', handler)).not.toThrow()
    MarkdownPreviewRenderer.unregisterCodeBlockPostProcessor('yylang')
  })
})
