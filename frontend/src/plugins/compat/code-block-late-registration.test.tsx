/**
 * A plugin registers its code block processors after the note was first drawn (plugin loading is
 * asynchronous, so after a page reload the note is usually on screen first). Both views must draw
 * the plugin's blocks as soon as the processor appears, not only after the note is reopened.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { act } from 'react'
import { ViewMode } from '../../components/ViewMode'
import { createLivePreviewField } from '../../editor/live-preview/live-preview-extension'
import {
  registerCodeBlockProcessor,
  unregisterAllForPlugin,
  onCodeBlockProcessorsChanged,
  resetCodeBlockProcessors,
} from './code-block-processor-registry'

const NOTE = '# Karte\n\n```latemap\nmarker: 1\n```\n'

afterEach(() => {
  resetCodeBlockProcessors()
  document.body.innerHTML = ''
})

describe('onCodeBlockProcessorsChanged', () => {
  it('fires on register and unregister, and stops after unsubscribe', () => {
    let calls = 0
    const off = onCodeBlockProcessorsChanged(() => { calls++ })
    registerCodeBlockProcessor('latemap', () => {}, 'p1')
    expect(calls).toBe(1)
    unregisterAllForPlugin('p1')
    expect(calls).toBe(2)
    unregisterAllForPlugin('p1')
    expect(calls).toBe(2)
    off()
    registerCodeBlockProcessor('latemap', () => {}, 'p1')
    expect(calls).toBe(2)
  })

  it('keeps notifying the other listeners when one throws', () => {
    let calls = 0
    onCodeBlockProcessorsChanged(() => { throw new Error('boom') })
    onCodeBlockProcessorsChanged(() => { calls++ })
    registerCodeBlockProcessor('latemap', () => {}, 'p1')
    expect(calls).toBe(1)
  })
})

describe('reading view', () => {
  it('draws a block of a language highlight.js does not know when its processor is already there', async () => {
    registerCodeBlockProcessor('latemap', (_src, el) => { el.textContent = 'MAP' }, 'p1')
    const { container } = render(<ViewMode content={NOTE} vaultId="v1" directoryTree={null} />)
    await waitFor(() => {
      expect(container.querySelector('.block-language-latemap')?.textContent).toBe('MAP')
    })
  })

  it('draws a block whose processor registers after the first render', async () => {
    const { container } = render(<ViewMode content={NOTE} vaultId="v1" directoryTree={null} />)
    expect(container.querySelector('.block-language-latemap')).toBeNull()

    act(() => {
      registerCodeBlockProcessor('latemap', (_src, el) => { el.textContent = 'MAP' }, 'p1')
    })

    await waitFor(() => {
      expect(container.querySelector('.block-language-latemap')?.textContent).toBe('MAP')
    })
  })
})

describe('Live Preview', () => {
  it('draws a block whose processor registers after the first render', async () => {
    const parent = document.createElement('div')
    document.body.appendChild(parent)
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: NOTE,
        extensions: [markdown({ extensions: GFM }), createLivePreviewField({ vaultId: 'v1', directoryTree: null, sourcePath: 'Karte.md' })],
      }),
    })
    try {
      expect(parent.querySelector('.block-language-latemap')).toBeNull()

      registerCodeBlockProcessor('latemap', (_src, el) => { el.textContent = 'MAP' }, 'p1')

      await waitFor(() => {
        expect(parent.querySelector('.block-language-latemap')?.textContent).toBe('MAP')
      })
    } finally {
      view.destroy()
    }
  })
})
