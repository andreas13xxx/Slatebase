import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiClient } from '../../api'
import { removeActiveFileView, setActiveFileView } from './file-view-registry'
import { VaultShim } from './shims/vault-shim'
import { TextFileView } from './view-registry'

/** Opens a plugin file view on `path`, as TabContent does for a Kanban board. */
function openBoard(apiClient: ApiClient, path: string) {
  const vault = new VaultShim('v1', 'Vault', apiClient, { name: '', path: '', type: 'directory', children: [] })
  const view = new TextFileView({ app: { vault } } as never)
  view.app = { vault } as never
  view.file = { path, name: 'Board.md', basename: 'Board', extension: 'md', stat: { mtime: 0, ctime: 0, size: 0 }, parent: null }
  setActiveFileView('v1', path, { key: `v1::${path}`, viewType: 'kanban', view, leaf: null as never, containerEl: view.containerEl })
}

function mockRequest(apiClient: ApiClient) {
  return vi.spyOn(apiClient as never as { request: () => Promise<unknown> }, 'request')
}

describe('deleting a file that is open in a plugin view', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it.each([
    ['the file', 'Boards/Board.md'],
    ['its folder', 'Boards'],
  ])('does not save it again when %s is deleted', async (_label, deleted) => {
    const apiClient = new ApiClient()
    mockRequest(apiClient).mockResolvedValue(undefined)
    const save = vi.spyOn(apiClient, 'saveFile').mockResolvedValue({} as never)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    openBoard(apiClient, 'Boards/Board.md')

    const deletion = apiClient.deleteContent('v1', deleted)
    await removeActiveFileView('v1', 'Boards/Board.md')
    await deletion

    expect(save).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Discarded a save'))
  })

  it('still saves when the delete fails', async () => {
    const apiClient = new ApiClient()
    mockRequest(apiClient).mockRejectedValue(new Error('nope'))
    const save = vi.spyOn(apiClient, 'saveFile').mockResolvedValue({} as never)
    openBoard(apiClient, 'Board.md')

    await expect(apiClient.deleteContent('v1', 'Board.md')).rejects.toThrow('nope')
    await removeActiveFileView('v1', 'Board.md')

    expect(save).toHaveBeenCalledOnce()
  })
})
