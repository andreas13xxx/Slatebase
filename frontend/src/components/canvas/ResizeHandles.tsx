/**
 * ResizeHandles — Renders 8 resize handles around a selected node.
 */

import { useTranslation } from '../../i18n'
import { memo } from 'react'
import type { ResizeHandle } from './useNodeResize'

interface ResizeHandlesProps {
  visible: boolean
  onResizeStart: (e: React.PointerEvent, handle: ResizeHandle) => void
}

/**
 * Corners are small squares just inside the corner, edges are thin strips along the inside of each
 * edge (Obsidian resizes by dragging the edge). Both sit INSIDE the node: `.canvas-node` clips its
 * overflow, so a handle hanging past the border could not be hit there. The middle of each edge is
 * left to the connection anchor, which sits above the strip.
 */
const HANDLES: Array<{ handle: ResizeHandle; style: React.CSSProperties; cursor: string; edge?: boolean }> = [
  { handle: 'nw', style: { top: 0, left: 0 }, cursor: 'nw-resize' },
  { handle: 'n', style: { top: 0, left: 8, right: 8, height: 6 }, cursor: 'n-resize', edge: true },
  { handle: 'ne', style: { top: 0, right: 0 }, cursor: 'ne-resize' },
  { handle: 'e', style: { top: 8, bottom: 8, right: 0, width: 6 }, cursor: 'e-resize', edge: true },
  { handle: 'se', style: { bottom: 0, right: 0 }, cursor: 'se-resize' },
  { handle: 's', style: { bottom: 0, left: 8, right: 8, height: 6 }, cursor: 's-resize', edge: true },
  { handle: 'sw', style: { bottom: 0, left: 0 }, cursor: 'sw-resize' },
  { handle: 'w', style: { top: 8, bottom: 8, left: 0, width: 6 }, cursor: 'w-resize', edge: true },
]

export const ResizeHandles = memo(function ResizeHandles({ visible, onResizeStart }: ResizeHandlesProps) {
  const { t } = useTranslation()
  if (!visible) return null

  return (
    <>
      {HANDLES.map(({ handle, style, cursor, edge }) => (
        <div
          key={handle}
          className={edge ? 'canvas-node__resize-handle canvas-node__resize-handle--edge' : 'canvas-node__resize-handle'}
          style={{ ...style, cursor, position: 'absolute' }}
          onPointerDown={(e) => onResizeStart(e, handle)}
          role="separator"
          aria-label={t('canvasUi.resize', { handle: handle })}
        />
      ))}
    </>
  )
})
