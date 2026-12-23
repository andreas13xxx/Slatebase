import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { FileNodeRenderer } from './FileNodeRenderer'
import { CanvasProvider } from '../../state/canvasContext'
import type { FileNode } from '../../canvas/types'
import type { DirectoryTree } from '../../types'

const NOTE = '---\nup: home\n---\n# Tomorrow\n\nSee [[Hub]].'

const tree = {
  name: 'v', path: '', type: 'directory',
  children: [{ name: 'Tomorrow.md', path: 'dir/Tomorrow.md', type: 'file' }],
} as unknown as DirectoryTree

function renderNode(file: string) {
  const node: FileNode = { id: 'f1', type: 'file', x: 10, y: 20, width: 260, height: 160, file }
  return render(
    <CanvasProvider content={JSON.stringify({ nodes: [node], edges: [] })} readOnly={false} onSave={vi.fn().mockResolvedValue(undefined)}>
      <FileNodeRenderer
        node={node}
        selected={false}
        onSelect={vi.fn()}
        onFileOpen={vi.fn()}
        directoryTree={tree}
        readOnly={false}
        vaultId="v1"
      />
    </CanvasProvider>,
  )
}

describe('FileNodeRenderer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows the note name without extension as a title above the card', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ content: NOTE }) }))
    const { container } = renderNode('dir/Tomorrow.md')
    const title = container.querySelector('.canvas-node-title')
    expect(title?.textContent).toBe('Tomorrow')
  })

  it('draws the note with the reading view: the heading and the link, no raw frontmatter', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ content: NOTE }) }))
    const { container } = renderNode('dir/Tomorrow.md')
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Tomorrow' })).toBeTruthy())
    expect(container.textContent).not.toContain('up: home')
    expect(container.querySelector('.canvas-node__file-md-rendered')).not.toBeNull()
  })
})
