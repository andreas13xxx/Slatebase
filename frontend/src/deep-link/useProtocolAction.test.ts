import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import { useProtocolAction } from './useProtocolAction'
import { consumeInvalidProtocolAction, storePendingProtocolAction } from './protocolAction'
import { clearProtocolHandlers, registerProtocolHandler, setProtocolPluginsSettled } from '../plugins/compat/protocol-handlers'
import * as Toast from '../components/ToastNotification'
import type { IApiClient } from '../api'

const vaults = [{ id: 'v1', name: 'Privat', permission: 'owner' as const }]

function setup() {
  const tabDispatch = vi.fn()
  const dispatch = vi.fn()
  const openSearch = vi.fn()
  const chooseVault = vi.fn()
  const saveFile = vi.fn().mockResolvedValue({})
  const fetchFileContent = vi.fn().mockRejectedValue({ code: 'FILE_NOT_FOUND' })
  const getVaultConfig = vi.fn().mockResolvedValue({ uniqueNoteDirectory: '', dailyNoteTemplate: '', dailyNoteFormat: null, dailyNotesDirectory: '' })
  const fetchVaultTree = vi.fn().mockResolvedValue({ name: '', path: '', type: 'directory', children: [] })
  const apiClient = { saveFile, fetchFileContent, getVaultConfig, fetchVaultTree } as unknown as IApiClient
  const view = renderHook(() => useProtocolAction({ vaults, selectedVaultId: 'v1', apiClient, tabDispatch, dispatch, openSearch, chooseVault }))
  return { tabDispatch, dispatch, openSearch, chooseVault, saveFile, fetchFileContent, getVaultConfig, ...view }
}

describe('useProtocolAction: built-in new', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    consumeInvalidProtocolAction()
    vi.spyOn(Toast, 'showToast').mockReturnValue('t')
    setProtocolPluginsSettled(true)
  })
  afterEach(() => {
    clearProtocolHandlers()
    vi.restoreAllMocks()
  })

  it('asks first and writes nothing before the user confirms', async () => {
    storePendingProtocolAction({ action: 'new', params: { vault: 'v1', file: 'a', content: 'x' } })
    const { result, saveFile, fetchFileContent } = setup()
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    expect(result.current.prompt?.pluginId).toBeNull()
    expect(result.current.prompt?.newRequest?.path).toBe('a.md')
    expect(saveFile).not.toHaveBeenCalled()
    expect(fetchFileContent).not.toHaveBeenCalled()
  })

  it('writes after confirm and opens the note', async () => {
    storePendingProtocolAction({ action: 'new', params: { vault: 'v1', file: 'a', content: 'x' } })
    const { result, saveFile, tabDispatch } = setup()
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    act(() => result.current.confirm())
    await waitFor(() => expect(saveFile).toHaveBeenCalledWith('v1', 'a.md', 'x'))
    await waitFor(() => expect(tabDispatch).toHaveBeenCalledTimes(2))
    expect(Toast.showToast).toHaveBeenCalledWith('success', expect.stringContaining('a.md'))
  })

  it('silent: writes but opens no tab', async () => {
    storePendingProtocolAction({ action: 'new', params: { vault: 'v1', file: 'a', silent: 'true' } })
    const { result, saveFile, tabDispatch } = setup()
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    act(() => result.current.confirm())
    await waitFor(() => expect(saveFile).toHaveBeenCalled())
    expect(tabDispatch).not.toHaveBeenCalled()
  })

  it('writes nothing when the user declines', async () => {
    storePendingProtocolAction({ action: 'new', params: { vault: 'v1', file: 'a' } })
    const { result, saveFile } = setup()
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    act(() => result.current.cancel())
    expect(result.current.prompt).toBeNull()
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('an unsafe link gets no prompt and no write', async () => {
    storePendingProtocolAction({ action: 'new', params: { vault: 'v1', file: '../x' } })
    const { result, saveFile } = setup()
    await waitFor(() => expect(Toast.showToast).toHaveBeenCalledWith('error', expect.any(String)))
    expect(result.current.prompt).toBeNull()
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('a plugin that handles "new" keeps it: no built-in prompt', async () => {
    registerProtocolHandler('demo', 'new', vi.fn())
    storePendingProtocolAction({ action: 'new', params: { file: 'a' } })
    const { result } = setup()
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    expect(result.current.prompt?.pluginId).toBe('demo')
    expect(result.current.prompt?.newRequest).toBeUndefined()
  })

  it('waits for the plugins to finish loading before the built-in takes "new"', async () => {
    setProtocolPluginsSettled(false)
    storePendingProtocolAction({ action: 'new', params: { file: 'a' } })
    const { result } = setup()
    await new Promise((r) => setTimeout(r, 800))
    expect(result.current.prompt).toBeNull()
    // The plugin registers late, as plugins do after the vault opened: it wins.
    registerProtocolHandler('demo', 'new', vi.fn())
    setProtocolPluginsSettled(true)
    await waitFor(() => expect(result.current.prompt).not.toBeNull())
    expect(result.current.prompt?.pluginId).toBe('demo')
  })

  it('takes "new" itself as soon as the plugins are settled without a handler', async () => {
    setProtocolPluginsSettled(false)
    storePendingProtocolAction({ action: 'new', params: { file: 'a' } })
    const { result } = setup()
    await new Promise((r) => setTimeout(r, 500))
    expect(result.current.prompt).toBeNull()
    setProtocolPluginsSettled(true)
    await waitFor(() => expect(result.current.prompt?.newRequest?.path).toBe('a.md'))
  })
})

describe('useProtocolAction: built-in daily, unique, search, choose-vault', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    consumeInvalidProtocolAction()
    vi.spyOn(Toast, 'showToast').mockReturnValue('t')
    setProtocolPluginsSettled(true)
  })
  afterEach(() => {
    clearProtocolHandlers()
    vi.restoreAllMocks()
  })

  it('search runs at once, without a question', async () => {
    storePendingProtocolAction({ action: 'search', params: { vault: 'Privat', query: 'foo' } })
    const { result, openSearch } = setup()
    await waitFor(() => expect(openSearch).toHaveBeenCalledWith('v1', 'foo'))
    expect(result.current.prompt).toBeNull()
  })

  it('search in an unknown vault ends in a toast', async () => {
    storePendingProtocolAction({ action: 'search', params: { vault: 'Nope', query: 'foo' } })
    const { openSearch } = setup()
    await waitFor(() => expect(Toast.showToast).toHaveBeenCalledWith('error', expect.any(String)))
    expect(openSearch).not.toHaveBeenCalled()
  })

  it('choose-vault runs at once', async () => {
    storePendingProtocolAction({ action: 'choose-vault', params: {} })
    const { chooseVault } = setup()
    await waitFor(() => expect(chooseVault).toHaveBeenCalledTimes(1))
  })

  it('unique asks first, then creates the note and opens it', async () => {
    storePendingProtocolAction({ action: 'unique', params: { content: 'hi' } })
    const { result, saveFile, tabDispatch, dispatch } = setup()
    await waitFor(() => expect(result.current.prompt?.uniqueRequest).toBeDefined())
    expect(saveFile).not.toHaveBeenCalled()
    act(() => result.current.confirm())
    await waitFor(() => expect(saveFile).toHaveBeenCalledWith('v1', expect.stringMatching(/^\d{14}\.md$/), 'hi'))
    await waitFor(() => expect(tabDispatch).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(dispatch).toHaveBeenCalled()) // explorer refresh
  })

  it('daily asks first and writes nothing before the user confirms', async () => {
    storePendingProtocolAction({ action: 'daily', params: { content: 'x' } })
    const { result, saveFile } = setup()
    await waitFor(() => expect(result.current.prompt?.dailyRequest?.mode).toBe('append'))
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('daily without content only opens the note: no write, no save toast', async () => {
    storePendingProtocolAction({ action: 'daily', params: {} })
    const { result, saveFile, tabDispatch, fetchFileContent } = setup()
    fetchFileContent.mockResolvedValue({ content: '# Heute', isBinary: false, isTruncated: false, etag: 'e' })
    await waitFor(() => expect(result.current.prompt?.dailyRequest?.mode).toBe('open'))
    act(() => result.current.confirm())
    await waitFor(() => expect(tabDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'OPEN_TAB' })))
    expect(saveFile).not.toHaveBeenCalledWith('v1', expect.stringContaining('Heute'), expect.anything(), expect.anything())
    expect(Toast.showToast).not.toHaveBeenCalledWith('success', expect.anything())
  })

  it('an invalid daily link ends in a toast, not in a dialog', async () => {
    storePendingProtocolAction({ action: 'daily', params: { append: 'true', prepend: 'true' } })
    const { result } = setup()
    await waitFor(() => expect(Toast.showToast).toHaveBeenCalledWith('error', expect.any(String)))
    expect(result.current.prompt).toBeNull()
  })

  it('a plugin handler keeps the action', async () => {
    registerProtocolHandler('my-plugin', 'daily', vi.fn())
    storePendingProtocolAction({ action: 'daily', params: {} })
    const { result } = setup()
    await waitFor(() => expect(result.current.prompt?.pluginId).toBe('my-plugin'))
    expect(result.current.prompt?.dailyRequest).toBeUndefined()
  })
})
