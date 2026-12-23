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
 * Corners are small squares centred on the corner, edges are thin strips centred on each border
 * (Obsidian resizes by dragging the edge). The node does not clip its overflow, so handles on the
 * border can be hit. The middle of each edge belongs to the connection anchor, which sits above.
 */
const HANDLES: Array<{ handle: ResizeHandle; style: React.CSSProperties; cursor: string; edge?: boolean }> = [
  { handle: 'nw', style: { top: -5, left: -5 }, cursor: 'nw-resize' },
  { handle: 'n', style: { top: -4, left: 6, right: 6, height: 8 }, cursor: 'n-resize', edge: true },
  { handle: 'ne', style: { top: -5, right: -5 }, cursor: 'ne-resize' },
  { handle: 'e', style: { top: 6, bottom: 6, right: -4, width: 8 }, cursor: 'e-resize', edge: true },
  { handle: 'se', style: { bottom: -5, right: -5 }, cursor: 'se-resize' },
  { handle: 's', style: { bottom: -4, left: 6, right: 6, height: 8 }, cursor: 's-resize', edge: true },
  { handle: 'sw', style: { bottom: -5, left: -5 }, cursor: 'sw-resize' },
  { handle: 'w', style: { top: 6, bottom: 6, left: -4, width: 8 }, cursor: 'w-resize', edge: true },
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
