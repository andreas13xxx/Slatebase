import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import React from 'react'
import { TagsView } from './TagsView'
import * as dialogBridge from '../../state/dialogBridge'

/** The buttons of the tag rows and file lists, without the filter toolbar. */
function rowButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((b) => b.closest('.context-panel-tags-tools') === null)
}

/** Opens a toolbar dropdown and picks one of its entries. */
async function pickFromMenu(menuLabel: string, entry: RegExp): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: menuLabel }))
  const item = screen.getByRole('menuitemcheckbox', { name: entry })
  const button = item.querySelector('button')
  if (button === null) throw new Error('menu entry has no button')
  await userEvent.click(button)
}
import type { TagEntry } from '../../state/documentPanelData'

describe('TagsView', () => {
  const defaultProps = {
    tags: [] as TagEntry[],
    loading: false,
    expandedTag: null as string | null,
    tagFiles: [] as string[],
    onTagClick: vi.fn(),
    onFileClick: vi.fn(),
  }

  it('shows loading indicator when loading is true', () => {
    render(React.createElement(TagsView, { ...defaultProps, loading: true }))
    expect(screen.getByText('Laden…')).toBeInTheDocument()
  })

  it('shows placeholder when no tags found', () => {
    render(React.createElement(TagsView, { ...defaultProps, tags: [] }))
    expect(screen.getByText('Keine Tags gefunden.')).toBeInTheDocument()
  })

  it('renders tags sorted alphabetically case-insensitive', () => {
    const tags: TagEntry[] = [
      { name: 'Zebra', count: 1 },
      { name: 'alpha', count: 3 },
      { name: 'Beta', count: 2 },
    ]
    render(React.createElement(TagsView, { ...defaultProps, tags }))

    const buttons = rowButtons()
    // Sorted: alpha, Beta, Zebra (case-insensitive)
    expect(buttons[0]).toHaveTextContent('#alpha')
    expect(buttons[1]).toHaveTextContent('#Beta')
    expect(buttons[2]).toHaveTextContent('#Zebra')
  })

  it('displays tag name with # prefix and occurrence count', () => {
    const tags: TagEntry[] = [{ name: 'project', count: 5 }]
    render(React.createElement(TagsView, { ...defaultProps, tags }))

    expect(screen.getByText('#project')).toBeInTheDocument()
    expect(screen.getByText('(5)')).toBeInTheDocument()
  })

  it('calls onTagClick when a tag is clicked', async () => {
    const user = userEvent.setup()
    const onTagClick = vi.fn()
    const tags: TagEntry[] = [{ name: 'todo', count: 2 }]
    render(React.createElement(TagsView, { ...defaultProps, tags, onTagClick }))

    await user.click(rowButtons()[0]!)
    expect(onTagClick).toHaveBeenCalledWith('todo')
  })

  it('shows file list when tag is expanded', () => {
    const tags: TagEntry[] = [{ name: 'project', count: 2 }]
    const tagFiles = ['notes/meeting.md', 'ideas/brainstorm.md']
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'project',
      tagFiles,
    }))

    // File paths are displayed without .md extension
    expect(screen.getByText('notes/meeting')).toBeInTheDocument()
    expect(screen.getByText('ideas/brainstorm')).toBeInTheDocument()
  })

  it('calls onFileClick with full path when a file in expanded tag is clicked', async () => {
    const user = userEvent.setup()
    const onFileClick = vi.fn()
    const tags: TagEntry[] = [{ name: 'project', count: 1 }]
    const tagFiles = ['notes/meeting.md']
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'project',
      tagFiles,
      onFileClick,
    }))

    await user.click(screen.getByText('notes/meeting'))
    expect(onFileClick).toHaveBeenCalledWith('notes/meeting.md')
  })

  it('sets aria-expanded on expanded tag button', () => {
    const tags: TagEntry[] = [
      { name: 'alpha', count: 1 },
      { name: 'beta', count: 2 },
    ]
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'alpha',
      tagFiles: ['file.md'],
    }))

    const buttons = rowButtons()
    // alpha is first (sorted), should be expanded; beta is second
    const alphaButton = buttons.find(b => b.textContent?.includes('#alpha'))
    const betaButton = buttons.find(b => b.textContent?.includes('#beta'))
    expect(alphaButton).toHaveAttribute('aria-expanded', 'true')
    expect(betaButton).toHaveAttribute('aria-expanded', 'false')
  })

  it('displays title attribute with full tag info for tooltip', () => {
    const tags: TagEntry[] = [{ name: 'project', count: 3 }]
    render(React.createElement(TagsView, { ...defaultProps, tags }))

    expect(rowButtons()[0]).toHaveAttribute('title', '#project (3)')
  })

  it('strips .md extension from file paths in expanded list', () => {
    const tags: TagEntry[] = [{ name: 'test', count: 1 }]
    const tagFiles = ['hello.md']
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'test',
      tagFiles,
    }))

    expect(screen.getByText('hello')).toBeInTheDocument()
  })

  it('preserves file paths without .md extension', () => {
    const tags: TagEntry[] = [{ name: 'test', count: 1 }]
    const tagFiles = ['data.csv']
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'test',
      tagFiles,
    }))

    expect(screen.getByText('data.csv')).toBeInTheDocument()
  })

  it('file buttons have title attribute with full path for tooltip', () => {
    const tags: TagEntry[] = [{ name: 'test', count: 1 }]
    const tagFiles = ['very/long/path/to/file.md']
    render(React.createElement(TagsView, {
      ...defaultProps,
      tags,
      expandedTag: 'test',
      tagFiles,
    }))

    const fileButton = screen.getByText('very/long/path/to/file').closest('button')
    expect(fileButton).toHaveAttribute('title', 'very/long/path/to/file.md')
  })

  describe('nested tags', () => {
    const nested: TagEntry[] = [
      { name: 'Rezepte/Hauptspeise', count: 2, files: ['a.md', 'b.md'] },
      { name: 'Rezepte/Nachtisch', count: 1, files: ['c.md'] },
      { name: 'flach', count: 1, files: ['d.md'] },
    ]

    it('collapses a family of tags into one row with the subtree total', () => {
      render(React.createElement(TagsView, { ...defaultProps, tags: nested }))

      expect(screen.getByText('#Rezepte')).toBeInTheDocument()
      expect(screen.getByText('(3)')).toBeInTheDocument()
      // Collapsed by default — that condensing is the point of the tree.
      expect(screen.queryByText('Hauptspeise')).not.toBeInTheDocument()
    })

    it('counts a note once even when it carries a parent and a child tag', () => {
      const tags: TagEntry[] = [
        { name: 'Rezepte', count: 1, files: ['a.md'] },
        { name: 'Rezepte/Hauptspeise', count: 1, files: ['a.md'] },
      ]
      render(React.createElement(TagsView, { ...defaultProps, tags }))

      // One note, one row: summing the two counts would claim two.
      expect(screen.getByText('(1)')).toBeInTheDocument()
    })

    it('reveals the children when the branch is expanded', async () => {
      const user = userEvent.setup()
      render(React.createElement(TagsView, { ...defaultProps, tags: nested }))

      await user.click(screen.getByLabelText('Tags unter Rezepte anzeigen'))

      // Children show only their own segment — the parent is already the row above.
      expect(screen.getByText('Hauptspeise')).toBeInTheDocument()
      expect(screen.getByText('Nachtisch')).toBeInTheDocument()
    })

    it('opens the full tag name when a child row is clicked', async () => {
      const user = userEvent.setup()
      const onTagClick = vi.fn()
      render(React.createElement(TagsView, { ...defaultProps, tags: nested, onTagClick }))

      await user.click(screen.getByLabelText('Tags unter Rezepte anzeigen'))
      await user.click(screen.getByText('Hauptspeise'))

      expect(onTagClick).toHaveBeenCalledWith('Rezepte/Hauptspeise')
    })

    it('toggles the branch when a row no note carries directly is clicked', async () => {
      const user = userEvent.setup()
      const onTagClick = vi.fn()
      render(React.createElement(TagsView, { ...defaultProps, tags: nested, onTagClick }))

      // No note is tagged `#Rezepte` itself, so its row has no file list to open.
      await user.click(screen.getByText('#Rezepte'))

      expect(onTagClick).not.toHaveBeenCalled()
      expect(screen.getByText('Hauptspeise')).toBeInTheDocument()
    })

    it('reveals a nested tag whose file list was expanded elsewhere', () => {
      render(React.createElement(TagsView, {
        ...defaultProps,
        tags: nested,
        expandedTag: 'Rezepte/Hauptspeise',
        tagFiles: ['a.md'],
      }))

      expect(screen.getByText('Hauptspeise')).toBeInTheDocument()
      expect(screen.getByText('a')).toBeInTheDocument()
    })

    it('leaves flat tags without a branch toggle', () => {
      render(React.createElement(TagsView, { ...defaultProps, tags: [{ name: 'flach', count: 1 }] }))

      expect(rowButtons()).toHaveLength(1)
    })
  })

  describe('filter, sort order and view mode', () => {
    const tags: TagEntry[] = [
      { name: 'Rezepte/Suppe', count: 2, files: ['a.md', 'b.md'] },
      { name: 'Arbeit', count: 5, files: ['a.md', 'b.md', 'c.md', 'd.md', 'e.md'] },
      { name: 'privat', count: 1, files: ['f.md'] },
    ]
    const rowNames = () =>
      screen.getAllByRole('button').filter((b) => b.className.includes('context-panel-tags-button')).map((b) => b.textContent)

    it('filters by name, ignoring case and a leading #', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await userEvent.type(screen.getByRole('searchbox', { name: 'Tags filtern …' }), '#ARB')
      expect(rowNames()).toEqual(['#Arbeit(5)'])
    })

    it('opens branches while filtering so a nested match is visible', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await userEvent.type(screen.getByRole('searchbox', { name: 'Tags filtern …' }), 'suppe')
      expect(rowNames()).toEqual(['#Rezepte(2)', 'Suppe(2)'])
    })

    it('says so when nothing matches', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await userEvent.type(screen.getByRole('searchbox', { name: 'Tags filtern …' }), 'zzz')
      expect(screen.getByText('Keine passenden Tags.')).toBeInTheDocument()
    })

    it('sorts by count, most first', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await pickFromMenu('Sortieren nach', /Häufigkeit \(viel zuerst\)/)
      expect(rowNames()).toEqual(['#Arbeit(5)', '#Rezepte(2)', '#privat(1)'])
    })

    it('sorts Z to A', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await pickFromMenu('Sortieren nach', /Name \(Z–A\)/)
      expect(rowNames()).toEqual(['#Rezepte(2)', '#privat(1)', '#Arbeit(5)'])
    })

    it('shows a flat list with full names', async () => {
      render(React.createElement(TagsView, { ...defaultProps, tags }))
      await pickFromMenu('Ansicht', /Liste/)
      expect(rowNames()).toEqual(['#Arbeit(5)', '#privat(1)', '#Rezepte/Suppe(2)'])
    })
  })

  it('reveals the branch of an expanded tag even when the spelling of its parent differs', () => {
    const tags: TagEntry[] = [
      { name: 'Rezepte/Suppe', count: 1, files: ['a.md'] },
      { name: 'rezepte/Salat', count: 1, files: ['b.md'] },
    ]
    render(React.createElement(TagsView, { ...defaultProps, tags, expandedTag: 'rezepte/Salat', tagFiles: ['b.md'] }))
    expect(screen.getByText('Salat')).toBeInTheDocument()
  })

  describe('rename, move and nesting', () => {
    const tags: TagEntry[] = [
      { name: 'alpha', count: 1 },
      { name: 'beta', count: 1 },
    ]

    it('offers no menu without write access', () => {
      render(React.createElement(TagsView, { ...defaultProps, tags, onTagRename: vi.fn() }))
      fireEvent.contextMenu(screen.getByText('#alpha'))
      expect(screen.queryByText('Umbenennen …')).toBeNull()
    })

    it('renames through the context menu and drops a typed #', async () => {
      const onTagRename = vi.fn().mockResolvedValue(undefined)
      vi.spyOn(dialogBridge, 'showPromptDialog').mockResolvedValue('#gamma')
      render(React.createElement(TagsView, { ...defaultProps, tags, canWrite: true, onTagRename }))
      fireEvent.contextMenu(screen.getByText('#alpha'))
      await userEvent.click(screen.getByText('Umbenennen …'))
      await waitFor(() => expect(onTagRename).toHaveBeenCalledWith('alpha', 'gamma'))
    })

    it('moves a tag under a parent, keeping its last segment', async () => {
      const onTagRename = vi.fn().mockResolvedValue(undefined)
      vi.spyOn(dialogBridge, 'showPromptDialog').mockResolvedValue('projekt')
      render(React.createElement(TagsView, { ...defaultProps, tags, canWrite: true, onTagRename }))
      fireEvent.contextMenu(screen.getByText('#alpha'))
      await userEvent.click(screen.getByText('Verschieben nach …'))
      await waitFor(() => expect(onTagRename).toHaveBeenCalledWith('alpha', 'projekt/alpha'))
    })

    it('refuses an invalid name without a request', async () => {
      const onTagRename = vi.fn()
      vi.spyOn(dialogBridge, 'showPromptDialog').mockResolvedValue('1bad')
      render(React.createElement(TagsView, { ...defaultProps, tags, canWrite: true, onTagRename }))
      fireEvent.contextMenu(screen.getByText('#alpha'))
      await userEvent.click(screen.getByText('Umbenennen …'))
      await waitFor(() => expect(dialogBridge.showPromptDialog).toHaveBeenCalled())
      expect(onTagRename).not.toHaveBeenCalled()
    })

    it('nests a tag by dropping it on another', () => {
      const onTagRename = vi.fn().mockResolvedValue(undefined)
      render(React.createElement(TagsView, { ...defaultProps, tags, canWrite: true, onTagRename }))
      const source = screen.getByText('#alpha').closest('.context-panel-tags-row') as HTMLElement
      const target = screen.getByText('#beta').closest('.context-panel-tags-row') as HTMLElement
      const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
      fireEvent.dragStart(source, { dataTransfer })
      fireEvent.dragOver(target, { dataTransfer })
      fireEvent.drop(target, { dataTransfer })
      expect(onTagRename).toHaveBeenCalledWith('alpha', 'beta/alpha')
    })
  })
})
