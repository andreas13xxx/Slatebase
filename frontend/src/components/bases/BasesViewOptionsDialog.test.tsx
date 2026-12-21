import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { BaseDocument } from '@slatebase/shared-contracts'
import { installObsidianGlobals } from '../../plugins/compat/install-globals'
import { registerBasesView, resetForVault } from '../../plugins/compat/bases-view-registry'
import { BasesViewOptionsDialog } from './BasesViewOptionsDialog'
import { getViewOption, setViewOption } from './base-edit'
import { setActiveVaultShimRef } from '../../plugins/compat/shims/vault-shim'

const doc: BaseDocument = {
  properties: {},
  views: [{ type: 'taskList', name: 'Today', _unknown: { showCount: true } }],
}

describe('setViewOption', () => {
  it('writes plugin option keys into the passthrough bucket and removes them again', () => {
    const next = setViewOption(doc, 0, 'enableSearch', true)
    expect(getViewOption(next.views[0]!, 'enableSearch')).toBe(true)
    expect(getViewOption(next.views[0]!, 'showCount')).toBe(true)
    const cleared = setViewOption(next, 0, 'enableSearch', undefined)
    expect(getViewOption(cleared.views[0]!, 'enableSearch')).toBeUndefined()
  })

  it('writes keys with a typed slot into that slot', () => {
    const next = setViewOption(doc, 0, 'limit', 25)
    expect(next.views[0]!.limit).toBe(25)
  })
})

describe('BasesViewOptionsDialog', () => {
  beforeEach(() => {
    installObsidianGlobals()
    resetForVault()
  })

  const props = (onChange: ReturnType<typeof vi.fn>) => ({
    doc,
    index: 0,
    columns: [{ id: 'note.status', label: 'status' }],
    typeOptions: [{ id: 'taskList', label: 'Task list' }],
    disabled: false,
    onChange,
    onClose: () => {},
  }) as unknown as Parameters<typeof BasesViewOptionsDialog>[0]

  it('renders the options a plugin declared and stores a change in the view', () => {
    registerBasesView('taskList', {
      name: 'Task list',
      factory: (_c, el) => ({ containerEl: el, load() {}, onDataUpdated() {} }),
      options: () => [
        { key: 'showCount', type: 'toggle', displayName: 'Show count', default: false },
        { type: 'group', displayName: 'Search', items: [{ key: 'enableSearch', type: 'toggle', displayName: 'Enable search' }] },
      ],
    }, 'tasks-plugin')
    const onChange = vi.fn()
    render(<BasesViewOptionsDialog {...props(onChange)} />)
    const showCount = screen.getByLabelText('Show count') as HTMLInputElement
    expect(showCount.checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Enable search'))
    expect(onChange).toHaveBeenCalledTimes(1)
    const update = onChange.mock.calls[0]![0] as (d: BaseDocument) => BaseDocument
    expect(getViewOption(update(doc).views[0]!, 'enableSearch')).toBe(true)
  })

  it('offers the vault files and folders a file/folder option lets through', () => {
    setActiveVaultShimRef({
      getFiles: () => [{ path: 'Notes/a.md', extension: 'md' }, { path: 'img/b.png', extension: 'png' }],
      getAllLoadedFiles: () => [{ path: '/', children: [] }, { path: 'Notes', children: [] }, { path: 'img', children: [] }, { path: 'Notes/a.md' }],
    } as never)
    registerBasesView('taskList', {
      name: 'Task list',
      factory: (_c, el) => ({ containerEl: el, load() {}, onDataUpdated() {} }),
      options: () => [
        { key: 'source', type: 'file', displayName: 'Source', filter: (f: { extension: string }) => f.extension === 'md' },
        { key: 'target', type: 'folder', displayName: 'Target' },
      ],
    }, 'tasks-plugin')
    const onChange = vi.fn()
    render(<BasesViewOptionsDialog {...props(onChange)} />)
    const fileList = (screen.getByLabelText('Source') as HTMLInputElement).list!
    expect(Array.from(fileList.options).map((o) => o.value)).toEqual(['Notes/a.md'])
    const folderList = (screen.getByLabelText('Target') as HTMLInputElement).list!
    expect(Array.from(folderList.options).map((o) => o.value)).toEqual(['img', 'Notes'])
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: 'Notes' } })
    const update = onChange.mock.calls.at(-1)![0] as (d: BaseDocument) => BaseDocument
    expect(getViewOption(update(doc).views[0]!, 'target')).toBe('Notes')
    setActiveVaultShimRef(null)
  })

  it('checks a formula option and names the syntax error', () => {
    registerBasesView('taskList', {
      name: 'Task list',
      factory: (_c, el) => ({ containerEl: el, load() {}, onDataUpdated() {} }),
      options: () => [{ key: 'score', type: 'formula', displayName: 'Score' }],
    }, 'tasks-plugin')
    const view = { ...doc, views: [{ type: 'taskList', name: 'Today', _unknown: { score: 'price * (2' } }] } as BaseDocument
    const { rerender } = render(<BasesViewOptionsDialog {...props(vi.fn())} doc={view} />)
    expect(screen.getByLabelText('Score').getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toMatch(/Formel ungültig/)
    const ok = { ...doc, views: [{ type: 'taskList', name: 'Today', _unknown: { score: 'price * 2' } }] } as BaseDocument
    rerender(<BasesViewOptionsDialog {...props(vi.fn())} doc={ok} />)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('writes a rename once on blur, not per keystroke', () => {
    const onChange = vi.fn()
    render(<BasesViewOptionsDialog {...props(onChange)} />)
    const field = screen.getByLabelText(/Name/)
    fireEvent.change(field, { target: { value: 'Heu' } })
    fireEvent.change(field, { target: { value: 'Heute' } })
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.blur(field)
    expect(onChange).toHaveBeenCalledTimes(1)
    const update = onChange.mock.calls[0]![0] as (d: BaseDocument) => BaseDocument
    expect(update(doc).views[0]!.name).toBe('Heute')
  })

  it('still writes the rename when the dialog closes without a blur (Escape)', () => {
    const onChange = vi.fn()
    const { unmount } = render(<BasesViewOptionsDialog {...props(onChange)} />)
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: 'Heute' } })
    unmount()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('says so when the view type has no settings of its own', () => {
    render(<BasesViewOptionsDialog {...props(vi.fn())} />)
    expect(screen.getByText(/keine weiteren Einstellungen/)).toBeTruthy()
  })
})

