import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { CommandPalette } from './CommandPalette'
import type { Command } from '../plugins/compat/command-registry'

function cmd(id: string, name: string, aliases?: string[]): Command {
  return { id, name, pluginId: 'p', callback: vi.fn(), ...(aliases ? { aliases } : {}) }
}

const commands = [cmd('p:a', 'Alpha'), cmd('p:b', 'Beta', ['Zweiter']), cmd('p:c', 'Gamma')]
const base = { commands, isOpen: true, onClose: vi.fn(), onExecute: vi.fn() }
const names = () => screen.getAllByRole('option').map((li) => li.querySelector('.command-palette-item-name')?.textContent)

describe('CommandPalette: pinned commands and aliases (Obsidian 1.16)', () => {
  it('lists pinned commands first, in their pinned order', () => {
    render(<CommandPalette {...base} pinnedIds={['p:c', 'p:b']} />)
    expect(names()).toEqual(['Gamma', 'Beta', 'Alpha'])
  })

  it('keeps pinned matches first while searching', () => {
    render(<CommandPalette {...base} pinnedIds={['p:c']} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'a' } })
    expect(names()).toEqual(['Gamma', 'Alpha', 'Beta'])
  })

  it('finds a command by one of its aliases', () => {
    render(<CommandPalette {...base} />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'zweit' } })
    expect(names()).toEqual(['Beta'])
  })

  it('pin button toggles without running the command', () => {
    const onTogglePin = vi.fn()
    const onExecute = vi.fn()
    render(<CommandPalette {...base} onExecute={onExecute} pinnedIds={['p:a']} onTogglePin={onTogglePin} />)
    fireEvent.click(screen.getByRole('button', { name: 'Befehl lösen' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Befehl anheften' })[0]!)
    expect(onTogglePin).toHaveBeenNthCalledWith(1, 'p:a')
    expect(onTogglePin).toHaveBeenNthCalledWith(2, 'p:b')
    expect(onExecute).not.toHaveBeenCalled()
  })

  it('shows no pin buttons without onTogglePin', () => {
    render(<CommandPalette {...base} pinnedIds={['p:a']} />)
    expect(screen.queryByRole('button', { name: /Befehl/ })).toBeNull()
  })
})
