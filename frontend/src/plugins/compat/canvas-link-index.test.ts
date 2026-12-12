import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearCanvasIndex,
  getCanvasIndexObject,
  removeCanvasIndex,
  renameCanvasIndex,
  updateCanvasIndex,
} from './canvas-link-index'
import { FileManagerShim } from './shims/file-manager-shim'
import type { IVaultShim } from './types'

const canvas = JSON.stringify({
  nodes: [
    { id: 'a', type: 'file', x: 0, y: 0, width: 10, height: 10, file: 'Notes/A.md' },
    { id: 'b', type: 'file', x: 0, y: 0, width: 10, height: 10, file: 'B.md', subpath: '#Head' },
    { id: 'c', type: 'text', x: 0, y: 0, width: 10, height: 10, text: 'hi' },
  ],
  edges: [],
})

describe('canvas-link-index', () => {
  beforeEach(() => {
    clearCanvasIndex()
    vi.restoreAllMocks()
  })

  it('lists the file nodes of a canvas as embeds', () => {
    updateCanvasIndex('x.canvas', canvas)
    const entry = getCanvasIndexObject()['x.canvas']
    expect(entry?.caches).toEqual({})
    expect(entry?.embeds.map(e => e.link)).toEqual(['Notes/A.md', 'B.md#Head'])
  })

  it('gives undefined for unknown paths and ignores non-canvas files', () => {
    updateCanvasIndex('note.md', canvas)
    expect(getCanvasIndexObject()['note.md']).toBeUndefined()
    expect(getCanvasIndexObject()['nope.canvas']).toBeUndefined()
  })

  it('drops the entry and warns when the canvas does not parse', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    updateCanvasIndex('x.canvas', canvas)
    updateCanvasIndex('x.canvas', '{ broken')
    expect(getCanvasIndexObject()['x.canvas']).toBeUndefined()
    expect(warn).toHaveBeenCalled()
  })

  it('follows rename and delete', () => {
    updateCanvasIndex('x.canvas', canvas)
    renameCanvasIndex('x.canvas', 'y.canvas')
    expect(getCanvasIndexObject()['x.canvas']).toBeUndefined()
    expect(getCanvasIndexObject()['y.canvas']?.embeds).toHaveLength(2)
    removeCanvasIndex('y.canvas')
    expect(Object.keys(getCanvasIndexObject())).toEqual([])
  })

  it('is reachable through fileManager.linkUpdaters without a gap warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const fm = FileManagerShim.wrapWithProxy(new FileManagerShim({} as IVaultShim)) as unknown as {
      linkUpdaters?: { canvas?: { canvas?: { index?: Record<string, { embeds: unknown[] }> } } }
    }
    updateCanvasIndex('x.canvas', canvas)
    expect(fm.linkUpdaters?.canvas?.canvas?.index?.['x.canvas']?.embeds).toHaveLength(2)
    expect(fm.linkUpdaters?.canvas?.canvas?.index?.['missing.canvas']).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
  })
})
