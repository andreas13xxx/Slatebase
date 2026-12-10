import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CommandRegistry } from './command-registry'
import { registerCoreAppCommands, type CoreAppCommandHandlers } from './core-commands-app'
import * as ToastNotificationModule from '../../components/ToastNotification'
import type { TabEntry } from '../../state/tabState'

function makeTab(overrides: Partial<TabEntry> = {}): TabEntry {
  return {
    id: 'vault-1::note.md', vaultId: 'vault-1', filePath: 'note.md', fileName: 'note.md',
    mode: 'live-preview', lastEditMode: 'live-preview', isBinary: false,
    content: '---\ntags: [a]\n---\nsaved', editBuffer: null, loading: false, error: null, pinned: false,
    ...overrides,
  }
}

describe('slatebase:copy-as-markdown', () => {
  let registry: CommandRegistry
  let tabs: TabEntry[]
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    registry = new CommandRegistry()
    tabs = [makeTab()]
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const handlers = {
      vaultId: 'vault-1',
      get tabState() { return { tabs, activeTabId: tabs[0]?.id ?? null } },
    } as unknown as CoreAppCommandHandlers
    registerCoreAppCommands(registry, () => handlers, 'de')
  })

  it('copies the whole note including the properties', async () => {
    registry.executeCommand('slatebase:copy-as-markdown')
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('---\ntags: [a]\n---\nsaved'))
  })

  it('copies the unsaved editor buffer of a dirty tab', async () => {
    tabs = [makeTab({ editBuffer: '---\ntags: [a, b]\n---\nunsaved' })]
    registry.executeCommand('slatebase:copy-as-markdown')
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('---\ntags: [a, b]\n---\nunsaved'))
  })

  it('tells why nothing was copied when the active tab is no note', async () => {
    const toast = vi.spyOn(ToastNotificationModule, 'showToast').mockReturnValue('t')
    tabs = [makeTab({ filePath: '__graph__', id: 'vault-1::__graph__' })]
    registry.executeCommand('slatebase:copy-as-markdown')
    await vi.waitFor(() => expect(toast).toHaveBeenCalledWith('error', expect.stringContaining('Markdown')))
    expect(writeText).not.toHaveBeenCalled()
    toast.mockRestore()
  })
})
