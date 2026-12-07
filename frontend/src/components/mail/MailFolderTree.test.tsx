import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MailFolderTree } from './MailFolderTree'
import type { MailboxTreeNode } from '../../api'

const tree: MailboxTreeNode[] = [
  {
    name: 'Archiv',
    path: 'Archiv',
    selectable: true,
    children: [{ name: '2025', path: 'Archiv/2025', selectable: true, children: [] }],
  },
  { name: 'INBOX', path: 'INBOX', selectable: true, children: [] },
]

describe('MailFolderTree', () => {
  it('collapses and expands a folder with subfolders', () => {
    render(<MailFolderTree nodes={tree} selectedPath="INBOX" onSelect={vi.fn()} />)
    expect(screen.getByText('2025')).toBeTruthy()
    const toggle = screen.getByRole('button', { expanded: true })
    fireEvent.click(toggle)
    expect(screen.queryByText('2025')).toBeNull()
    fireEvent.click(screen.getByRole('button', { expanded: false }))
    expect(screen.getByText('2025')).toBeTruthy()
  })

  it('keeps the branch of the selected folder open', () => {
    render(<MailFolderTree nodes={tree} selectedPath="Archiv/2025" onSelect={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { expanded: true }))
    expect(screen.getByText('2025')).toBeTruthy()
  })

  it('names the folder in the toggle label', () => {
    render(<MailFolderTree nodes={tree} selectedPath="INBOX" onSelect={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Archiv/, expanded: true })).toBeTruthy()
  })

  it('toggles with Enter and Space from the keyboard', async () => {
    const user = userEvent.setup()
    render(<MailFolderTree nodes={tree} selectedPath="INBOX" onSelect={vi.fn()} />)
    const toggle = screen.getByRole('button', { expanded: true })
    toggle.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByText('2025')).toBeNull()
    await user.keyboard(' ')
    expect(screen.getByText('2025')).toBeTruthy()
  })

  it('selects a folder on click', () => {
    const onSelect = vi.fn()
    render(<MailFolderTree nodes={tree} selectedPath={null} onSelect={onSelect} />)
    fireEvent.click(screen.getByText('INBOX'))
    expect(onSelect).toHaveBeenCalledWith('INBOX')
  })
})
