import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import { PluginLeafEditors, type ILeafEditorApiClient } from './PluginLeafEditors'
import { mountLeafEditor, unmountLeafEditor, __resetLeafEditorsForTests } from '../plugins/compat/leaf-editor-bridge'

function createMockApiClient(content = '# Note'): ILeafEditorApiClient & { fetchFileContent: ReturnType<typeof vi.fn> } {
  return {
    fetchFileContent: vi.fn(async (_v: string, path: string) => ({ path, name: path, content, size: content.length, encoding: 'utf-8' as const, isBinary: false, isTruncated: false })),
    saveFile: vi.fn(async () => ({})),
  }
}

describe('PluginLeafEditors', () => {
  afterEach(() => { act(() => __resetLeafEditorsForTests()); document.body.innerHTML = '' })

  it('draws an editor for the note into the leaf element, and hands its view to the leaf', async () => {
    const apiClient = createMockApiClient('# Hello leaf')
    render(<PluginLeafEditors vaultId="v1" apiClient={apiClient} directoryTree={null} />)
    const el = document.createElement('div')
    document.body.appendChild(el)
    const onViewChange = vi.fn()
    act(() => mountLeafEditor({ leafId: 'l1', el, filePath: 'n.md', onViewChange, onOpenLink: vi.fn() }))
    await waitFor(() => expect(el.querySelector('.cm-editor')).not.toBeNull())
    expect(apiClient.fetchFileContent).toHaveBeenCalledWith('v1', 'n.md')
    expect(el.textContent).toContain('Hello leaf')
    await waitFor(() => expect(onViewChange).toHaveBeenCalledWith(expect.objectContaining({ dom: expect.anything() })))
    act(() => unmountLeafEditor('l1'))
    expect(el.querySelector('.cm-editor')).toBeNull()
    expect(onViewChange).toHaveBeenLastCalledWith(null)
  })

  it('shows a load error instead of an editor', async () => {
    const apiClient = createMockApiClient()
    apiClient.fetchFileContent.mockRejectedValueOnce(new Error('gone'))
    render(<PluginLeafEditors vaultId="v1" apiClient={apiClient} directoryTree={null} />)
    const el = document.createElement('div')
    document.body.appendChild(el)
    act(() => mountLeafEditor({ leafId: 'l2', el, filePath: 'x.md', onViewChange: vi.fn(), onOpenLink: vi.fn() }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('gone'))
  })
})
