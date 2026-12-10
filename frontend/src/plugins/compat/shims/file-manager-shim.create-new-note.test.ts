import { describe, it, expect, vi, beforeEach } from 'vitest'

const config: Record<string, unknown> = { newFileLocation: 'root', newFileFolderPath: '' }
vi.mock('../../../state/vaultAppConfigStore', () => ({
  getAppConfigValue: (key: string) => config[key],
}))

import { FileManagerShim } from './file-manager-shim'
import type { IVaultShim, TFile, TFolder } from '../types'

function makeFolder(path: string): TFolder {
  return { path, name: path.slice(path.lastIndexOf('/') + 1), children: [], parent: null, isRoot: () => path === '' }
}

function fakeVault(existing: { files?: string[]; folders?: string[] } = {}) {
  const files = new Set(existing.files ?? [])
  const folders = new Set(existing.folders ?? [])
  const created: string[] = []
  const vault = {
    async create(path: string, data: string) {
      files.add(path)
      created.push(`${path}|${data}`)
      return { path } as TFile
    },
    getAbstractFileByPath(path: string) {
      if (folders.has(path)) return makeFolder(path)
      return files.has(path) ? ({ path } as TFile) : null
    },
  } as unknown as IVaultShim
  return { vault, created }
}

describe('FileManagerShim.createNewNote (Obsidian 1.16)', () => {
  beforeEach(() => {
    config['newFileLocation'] = 'root'
    config['newFileFolderPath'] = ''
  })

  it('creates "Untitled.md" in the vault root by default', async () => {
    const { vault, created } = fakeVault()
    const file = await new FileManagerShim(vault).createNewNote()
    expect(file.path).toBe('Untitled.md')
    expect(created).toEqual(['Untitled.md|'])
  })

  it('gives a taken name a number suffix', async () => {
    const { vault } = fakeVault({ files: ['Untitled.md', 'Untitled 1.md'] })
    const file = await new FileManagerShim(vault).createNewNote()
    expect(file.path).toBe('Untitled 2.md')
  })

  it('uses options.parent and options.name', async () => {
    const { vault } = fakeVault({ folders: ['notes'] })
    const file = await new FileManagerShim(vault).createNewNote({ parent: makeFolder('notes'), name: 'Idea' })
    expect(file.path).toBe('notes/Idea.md')
  })

  it('creates an empty file of another type for a name with an extension', async () => {
    const { vault, created } = fakeVault()
    const file = await new FileManagerShim(vault).createNewNote({ name: 'Board.canvas' })
    expect(file.path).toBe('Board.canvas')
    expect(created).toEqual(['Board.canvas|'])
  })

  it('keeps a trailing number after a dot as part of the note name', async () => {
    const { vault } = fakeVault()
    const file = await new FileManagerShim(vault).createNewNote({ name: 'Plan v1.2' })
    expect(file.path).toBe('Plan v1.2.md')
  })

  it('does not read a leading dot as an extension', async () => {
    const { vault } = fakeVault()
    const file = await new FileManagerShim(vault).createNewNote({ name: '.hidden' })
    expect(file.path).toBe('.hidden.md')
  })

  it('does not double the .md extension', async () => {
    const { vault } = fakeVault()
    const file = await new FileManagerShim(vault).createNewNote({ name: 'Idea.md' })
    expect(file.path).toBe('Idea.md')
  })

  it('follows newFileLocation "current" with the sourcePath folder', async () => {
    config['newFileLocation'] = 'current'
    const { vault } = fakeVault({ folders: ['projects'] })
    const file = await new FileManagerShim(vault).createNewNote({ sourcePath: 'projects/a.md' })
    expect(file.path).toBe('projects/Untitled.md')
  })

  it('follows newFileLocation "folder" and falls back to the root when it is missing', async () => {
    config['newFileLocation'] = 'folder'
    config['newFileFolderPath'] = 'Inbox'
    const present = fakeVault({ folders: ['Inbox'] })
    expect((await new FileManagerShim(present.vault).createNewNote()).path).toBe('Inbox/Untitled.md')
    const missing = fakeVault()
    expect((await new FileManagerShim(missing.vault).createNewNote()).path).toBe('Untitled.md')
  })

  it('is reachable through the Proxy wrapper', async () => {
    const { vault } = fakeVault()
    const wrapped = FileManagerShim.wrapWithProxy(new FileManagerShim(vault))
    expect((await wrapped.createNewNote()).path).toBe('Untitled.md')
  })
})
