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
  const saveFile = vi.fn().mockResolvedValue({})
  const fetchFileContent = vi.fn().mockRejectedValue({ code: 'FILE_NOT_FOUND' })
  const apiClient = { saveFile, fetchFileContent } as unknown as IApiClient
  const view = renderHook(() => useProtocolAction({ vaults, selectedVaultId: 'v1', apiClient, tabDispatch }))
  return { tabDispatch, saveFile, fetchFileContent, ...view }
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
