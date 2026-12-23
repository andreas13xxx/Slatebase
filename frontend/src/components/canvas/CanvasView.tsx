/**
 * CanvasView — Main container component for rendering Obsidian .canvas files.
 * Manages viewport (zoom/pan), wires CanvasProvider, and orchestrates rendering layers.
 */

import { useTranslation } from '../../i18n'
import { useCallback, useRef, useState, useEffect } from 'react'
import { useLongPress } from '../../hooks/useLongPress'
import { toBlob } from 'html-to-image'
import { CanvasProvider, useCanvasContext } from '../../state/canvasContext'
import type { DirectoryTree } from '../../types'
import type { CanvasNode, CanvasEdge, TextNode, FileNode, LinkNode, GroupNode } from '../../canvas/types'
import { parseCanvas } from '../../canvas'
import { showToast } from '../ToastNotification'
import { TextNodeRenderer } from './TextNodeRenderer'
import { FileNodeRenderer } from './FileNodeRenderer'
import { LinkNodeRenderer } from './LinkNodeRenderer'
import { GroupNodeRenderer } from './GroupNodeRenderer'
import { EdgeRenderer } from './EdgeRenderer'
import { CanvasMinimap } from './CanvasMinimap'
import { EdgeContextMenu } from './EdgeContextMenu'
import { CanvasContextMenu } from './CanvasContextMenu'
import type { CanvasContextAction } from './CanvasContextMenu'
import { CanvasToolbar } from './CanvasToolbar'
import type { CanvasViewMode } from './CanvasToolbar'
import { CanvasSourceView } from './CanvasSourceView'
import { useViewportCulling } from './useViewportCulling'
import { startPinch, pinchViewport } from './touch-gestures'
import type { PinchStart, Point } from './touch-gestures'
import { generateCanvasId, computeFitViewport, computeContentBounds } from './canvas-utils'
import { setActiveCanvasController, clearActiveCanvasController } from '../../state/activeCanvasBridge'
import './CanvasView.css'

// ─── Props ────────────────────────────────────────────────────────────────────

export interface CanvasViewProps {
  vaultId: string
  filePath: string
  /** Raw JSON content of the .canvas file. */
  content: string
  /** Whether the canvas is read-only (no editing). */
  readOnly: boolean
  /** Callback to save changes (receives serialized JSON). */
  onSave: (content: string) => Promise<void>
  /** Callback to open a vault file in a new tab. */
  onFileOpen: (path: string) => void
  /** Directory tree for resolving file references. */
  directoryTree: DirectoryTree | null
  /** Auth token for file previews. */
  token?: string
  /** Callback to save file content. */
  onFileSave?: (filePath: string, content: string) => Promise<void>
}

/**
 * CanvasView wraps the inner canvas with the CanvasProvider.
 */
export function CanvasView(props: CanvasViewProps) {
  return (
    <CanvasProvider content={props.content} readOnly={props.readOnly} onSave={props.onSave}>
      <CanvasViewInner {...props} />
    </CanvasProvider>
  )
}

// ─── Constants ────────────────────────────────────────────────────────────────

const MIN_ZOOM = 0.1
const MAX_ZOOM = 4.0
const ZOOM_STEP = 0.1
const GRID_SIZE = 20
/** Pixels (in canvas space) the viewport shifts per arrow key press. */
const PAN_STEP = 50
/** Canvas-space margin around content when exporting as an image. */
const EXPORT_PADDING = 50
/** Oversampling factor for the exported PNG, independent of the live viewport's zoom or the viewer's screen DPI — keeps the export crisp regardless of either. */
const EXPORT_PIXEL_RATIO = 2

// ─── Inner Component ──────────────────────────────────────────────────────────

function CanvasViewInner({ vaultId, filePath, readOnly, onFileOpen, directoryTree, token, onFileSave }: CanvasViewProps) {
  const { t } = useTranslation()
  const { state, dispatch, save } = useCanvasContext()
  const containerRef = useRef<HTMLDivElement>(null)
  // Dispatch on the pressed element so handleContextMenu can find the node under the finger.
  const longPress = useLongPress({ dispatchOnTarget: true })
  // Edges run their own long-press, and text fields keep the native selection/paste menu.
  const { onPointerDown: longPressPointerDown } = longPress
  const transformLayerRef = useRef<HTMLDivElement>(null)
  const [isPanning, setIsPanning] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [showMinimap, setShowMinimap] = useState(true)
  const [containerSize, setContainerSize] = useState({ width: 800, height: 600 })
  const [edgeContextMenu, setEdgeContextMenu] = useState<{ edge: CanvasEdge; x: number; y: number } | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; targetNodeId: string | null } | null>(null)
  const [viewMode, setViewMode] = useState<CanvasViewMode>('visual')
  const panStartRef = useRef<{ x: number; y: number; viewX: number; viewY: number } | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [hasClipboard, setHasClipboard] = useState(false)
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null)
  const [editingMode, setEditingMode] = useState<'content' | 'path'>('content')
  const [isDragOver, setIsDragOver] = useState(false)

  const { document, viewport, parseError, dirty, selectedNodeIds, selectedEdgeIds } = state

  // ─── Track container size for viewport culling + minimap ──────────────────
  useEffect(() => {
    if (!containerRef.current) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerSize({ width: entry.contentRect.width, height: entry.contentRect.height })
      }
    })
    observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [])

  // ─── Clipboard for copy/paste ─────────────────────────────────────────────
  const clipboardRef = useRef<CanvasNode[]>([])

  // ─── Toolbar add-node handlers (center of visible viewport) ───────────────

  const addNodeAtCenter = useCallback((type: 'text' | 'file' | 'link' | 'group') => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const cx = (rect.width / 2) / viewport.zoom - viewport.x
    const cy = (rect.height / 2) / viewport.zoom - viewport.y

    let node: CanvasNode
    switch (type) {
      case 'text':
        node = { id: generateCanvasId(), type: 'text', x: cx - 100, y: cy - 50, width: 200, height: 100, text: '' }
        break
      case 'file':
        node = { id: generateCanvasId(), type: 'file', x: cx - 100, y: cy - 40, width: 200, height: 80, file: '' }
        break
      case 'link':
        node = { id: generateCanvasId(), type: 'link', x: cx - 150, y: cy - 110, width: 300, height: 220, url: 'https://' }
        break
      case 'group':
        node = { id: generateCanvasId(), type: 'group', x: cx - 150, y: cy - 100, width: 300, height: 200, label: 'Gruppe' }
        break
    }
    dispatch({ type: 'ADD_NODE', payload: { node } })
  }, [viewport, dispatch])

  // ─── Keyboard Shortcuts ───────────────────────────────────────────────────

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      // Ignore keyboard shortcuts when focus is inside a textarea or input
      // Ignore them in a note card's editor too, or Backspace there would delete the selected node.
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'TEXTAREA' || tag === 'INPUT' || (e.target as HTMLElement)?.isContentEditable) return

      if (e.key === ' ' && !e.repeat) {
        setSpaceHeld(true)
      }
      // Ctrl+Z / Cmd+Z → Undo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault()
        dispatch({ type: 'UNDO' })
      }
      // Ctrl+Shift+Z / Cmd+Shift+Z → Redo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && e.shiftKey) {
        e.preventDefault()
        dispatch({ type: 'REDO' })
      }
      // Ctrl+Y → Redo (alternative)
      if ((e.ctrlKey || e.metaKey) && e.key === 'y') {
        e.preventDefault()
        dispatch({ type: 'REDO' })
      }
      // Ctrl+S / Cmd+S → Save
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault()
        void save()
      }
      // Ctrl+C / Cmd+C → Copy selected nodes
      if ((e.ctrlKey || e.metaKey) && e.key === 'c' && !readOnly) {
        const selected = document?.nodes.filter((n) => selectedNodeIds.has(n.id)) ?? []
        if (selected.length > 0) {
          clipboardRef.current = selected
          setHasClipboard(true)
        }
      }
      // Ctrl+V / Cmd+V → Paste copied nodes
      if ((e.ctrlKey || e.metaKey) && e.key === 'v' && !readOnly) {
        if (clipboardRef.current.length > 0) {
          const offset = 30
          const newIds: string[] = []
          for (const node of clipboardRef.current) {
            const newNode: CanvasNode = { ...node, id: generateCanvasId(), x: node.x + offset, y: node.y + offset }
            dispatch({ type: 'ADD_NODE', payload: { node: newNode } })
            newIds.push(newNode.id)
          }
          dispatch({ type: 'SELECT_NODES', payload: { nodeIds: newIds } })
        }
      }
      // Ctrl+A / Cmd+A → Select all
      if ((e.ctrlKey || e.metaKey) && e.key === 'a' && document) {
        e.preventDefault()
        dispatch({ type: 'SELECT_NODES', payload: { nodeIds: document.nodes.map((n) => n.id) } })
      }
      // Delete / Backspace → Delete selected
      if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly) {
        const nodeIds = [...selectedNodeIds]
        const edgeIds = [...selectedEdgeIds]
        if (nodeIds.length > 0) {
          dispatch({ type: 'DELETE_NODES', payload: { nodeIds } })
        }
        if (edgeIds.length > 0) {
          dispatch({ type: 'DELETE_EDGES', payload: { edgeIds } })
        }
      }
      // Escape → Deselect
      if (e.key === 'Escape') {
        dispatch({ type: 'DESELECT_ALL' })
        setContextMenu(null)
      }
      // T → Add text node at center
      if (e.key === 't' && !e.ctrlKey && !e.metaKey && !e.altKey && !readOnly) {
        addNodeAtCenter('text')
      }
      // F → Add file node at center (only without modifier)
      if (e.key === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey && !readOnly) {
        addNodeAtCenter('file')
      }
      // G → Add group at center
      if (e.key === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey && !readOnly) {
        addNodeAtCenter('group')
      }
      // Arrow keys → Pan viewport (accessibility alternative to mouse drag)
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        switch (e.key) {
          case 'ArrowLeft':
            e.preventDefault()
            dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, x: viewport.x + PAN_STEP } })
            break
          case 'ArrowRight':
            e.preventDefault()
            dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, x: viewport.x - PAN_STEP } })
            break
          case 'ArrowUp':
            e.preventDefault()
            dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, y: viewport.y + PAN_STEP } })
            break
          case 'ArrowDown':
            e.preventDefault()
            dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, y: viewport.y - PAN_STEP } })
            break
        }
      }
    }

    function handleKeyUp(e: KeyboardEvent) {
      if (e.key === ' ') {
        setSpaceHeld(false)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [dispatch, save, readOnly, selectedNodeIds, selectedEdgeIds, document, addNodeAtCenter, viewport])

  // ─── Zoom ─────────────────────────────────────────────────────────────────

  const handleWheel = useCallback((e: React.WheelEvent) => {
    // Don't zoom when the wheel event originates inside any canvas node
    const target = e.target as HTMLElement
    if (target.closest('.canvas-node')) return

    e.preventDefault()
    const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
    const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewport.zoom + delta))
    dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, zoom: newZoom } })
  }, [viewport, dispatch])

  // ─── Pan ──────────────────────────────────────────────────────────────────

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    // Left click on background → deselect (panning itself runs on pointer events below)
    if (e.button === 0 && !spaceHeld && e.target === e.currentTarget) {
      dispatch({ type: 'DESELECT_ALL' })
    }
  }, [spaceHeld, dispatch])

  /** Touch pointers that went down on the background: one pans, two pinch. */
  const touchPointersRef = useRef(new Map<number, Point>())
  const pinchRef = useRef<PinchStart | null>(null)
  /** Touch pointers that went down on a node: while one is dragging, background touches must not pan or pinch. */
  const nodeTouchIdsRef = useRef(new Set<number>())
  /** The latest viewport, for pointer handlers whose closure may predate the last dispatch. */
  const viewportRef = useRef(viewport)
  useEffect(() => {
    viewportRef.current = viewport
  }, [viewport])

  const stopPanning = useCallback(() => {
    setIsPanning(false)
    panStartRef.current = null
    pinchRef.current = null
  }, [])

  const handlePanPointerDown = useCallback((e: React.PointerEvent<Element>): boolean => {
    const target = e.target as Element
    const capture = () => {
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* not supported (jsdom) */ }
    }
    if (e.pointerType === 'touch') {
      // Nodes drag themselves; edges and text fields keep their own gestures.
      if (target.closest('.canvas-node')) nodeTouchIdsRef.current.add(e.pointerId)
      if (target.closest('.canvas-node, .canvas-edge-hit, textarea, input, [contenteditable="true"]')) return false
      // A finger is dragging a node: a second one on the background must not move the viewport under it.
      if (nodeTouchIdsRef.current.size > 0) return false
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      capture()
      const pts = [...touchPointersRef.current.values()]
      const rect = containerRef.current?.getBoundingClientRect()
      const [a, b] = pts
      if (a && b && rect) {
        pinchRef.current = startPinch(a, b, { x: viewport.x, y: viewport.y }, viewport.zoom, { x: rect.left, y: rect.top })
        panStartRef.current = null
      } else {
        panStartRef.current = { x: e.clientX, y: e.clientY, viewX: viewport.x, viewY: viewport.y }
      }
      setIsPanning(true)
      return true
    }
    // Mouse/pen: middle button or space + left button (not over a node: that drags the node, as before)
    if (!target.closest('.canvas-node') && (e.button === 1 || (spaceHeld && e.button === 0))) {
      e.preventDefault()
      capture()
      setIsPanning(true)
      panStartRef.current = { x: e.clientX, y: e.clientY, viewX: viewport.x, viewY: viewport.y }
    }
    return false
  }, [spaceHeld, viewport])

  const handlePanPointerMove = useCallback((e: React.PointerEvent<Element>) => {
    if (e.pointerType === 'touch') {
      const pointers = touchPointersRef.current
      if (!pointers.has(e.pointerId)) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const [a, b] = [...pointers.values()]
      const rect = containerRef.current?.getBoundingClientRect()
      if (a && b && pinchRef.current && rect) {
        dispatch({
          type: 'SET_VIEWPORT',
          payload: pinchViewport(pinchRef.current, a, b, { x: rect.left, y: rect.top }, MIN_ZOOM, MAX_ZOOM),
        })
        return
      }
    }
    if (!isPanning || !panStartRef.current) return
    const dx = e.clientX - panStartRef.current.x
    const dy = e.clientY - panStartRef.current.y
    dispatch({
      type: 'SET_VIEWPORT',
      payload: {
        ...viewport,
        x: panStartRef.current.viewX + dx / viewport.zoom,
        y: panStartRef.current.viewY + dy / viewport.zoom,
      },
    })
  }, [isPanning, viewport, dispatch])

  const handlePanPointerEnd = useCallback((e: React.PointerEvent<Element>) => {
    if (e.pointerType !== 'touch') {
      stopPanning()
      return
    }
    nodeTouchIdsRef.current.delete(e.pointerId)
    const pointers = touchPointersRef.current
    if (!pointers.delete(e.pointerId)) return
    pinchRef.current = null
    const rest = [...pointers.values()][0]
    if (rest) {
      // One finger left after a pinch: continue as a one-finger pan from where it is now. Read the
      // viewport from the ref: this closure may predate the last pinch dispatch.
      const latest = viewportRef.current
      panStartRef.current = { x: rest.x, y: rest.y, viewX: latest.x, viewY: latest.y }
    } else {
      stopPanning()
    }
  }, [stopPanning])

  const onCanvasPointerDown = useCallback((e: React.PointerEvent<Element>) => {
    handlePanPointerDown(e)
    // A second finger means pinch, not a long press.
    if (touchPointersRef.current.size > 1) return
    if (e.target instanceof Element && e.target.closest('.canvas-edge-hit, textarea, input, [contenteditable="true"]')) return
    longPressPointerDown(e)
  }, [handlePanPointerDown, longPressPointerDown])
  const onCanvasPointerMove = useCallback((e: React.PointerEvent<Element>) => {
    handlePanPointerMove(e)
    longPress.onPointerMove(e)
  }, [handlePanPointerMove, longPress])
  const onCanvasPointerUp = useCallback((e: React.PointerEvent<Element>) => {
    handlePanPointerEnd(e)
    longPress.onPointerUp()
  }, [handlePanPointerEnd, longPress])
  const onCanvasPointerCancel = useCallback((e: React.PointerEvent<Element>) => {
    handlePanPointerEnd(e)
    longPress.onPointerCancel()
  }, [handlePanPointerEnd, longPress])

  // ─── Double-click → Create new TextNode ───────────────────────────────────

  const handleDoubleClick = useCallback((e: React.MouseEvent) => {
    if (readOnly || spaceHeld) return
    // Only trigger on the background (not on nodes)
    if (e.target !== e.currentTarget) return

    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return

    // Convert screen coordinates to canvas coordinates
    const canvasX = (e.clientX - rect.left) / viewport.zoom - viewport.x
    const canvasY = (e.clientY - rect.top) / viewport.zoom - viewport.y

    const newNode: TextNode = {
      id: generateCanvasId(),
      type: 'text',
      x: canvasX - 100, // Center the node at click position
      y: canvasY - 50,
      width: 200,
      height: 100,
      text: '',
    }

    dispatch({ type: 'ADD_NODE', payload: { node: newNode } })
  }, [readOnly, spaceHeld, viewport, dispatch])

  // ─── Context Menu (Right-Click) ──────────────────────────────────────────

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    // Find if right-click is on a node
    const target = e.target as HTMLElement
    const nodeEl = target.closest('[data-node-id]') as HTMLElement | null
    const targetNodeId = nodeEl?.dataset['nodeId'] ?? null

    // If right-clicking a node, select it if not already selected
    if (targetNodeId && !selectedNodeIds.has(targetNodeId)) {
      dispatch({ type: 'SELECT_NODES', payload: { nodeIds: [targetNodeId] } })
    }

    setContextMenu({ x: e.clientX, y: e.clientY, targetNodeId })
  }, [selectedNodeIds, dispatch])

  /** Convert screen coordinates to canvas coordinates. */
  const screenToCanvas = useCallback((screenX: number, screenY: number) => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return {
      x: (screenX - rect.left) / viewport.zoom - viewport.x,
      y: (screenY - rect.top) / viewport.zoom - viewport.y,
    }
  }, [viewport])

  // ─── Fit to View ──────────────────────────────────────────────────────────

  const fitToView = useCallback(() => {
    if (!document || !containerRef.current) return
    const bounds = computeContentBounds(document.nodes)
    if (!bounds) return
    const rect = containerRef.current.getBoundingClientRect()
    dispatch({ type: 'SET_VIEWPORT', payload: computeFitViewport(bounds, rect, 50, MIN_ZOOM) })
  }, [document, dispatch])

  /** `canvas:jump-to-group` — pans/zooms to the single selected group node. */
  const jumpToSelectedGroup = useCallback((): boolean => {
    if (!document || !containerRef.current || selectedNodeIds.size !== 1) return false
    const [id] = selectedNodeIds
    const node = document.nodes.find((n) => n.id === id)
    if (!node || node.type !== 'group') return false

    const rect = containerRef.current.getBoundingClientRect()
    const bounds = { minX: node.x, minY: node.y, maxX: node.x + node.width, maxY: node.y + node.height }
    dispatch({ type: 'SET_VIEWPORT', payload: computeFitViewport(bounds, rect, 50, MIN_ZOOM) })
    return true
  }, [document, selectedNodeIds, dispatch])

  /**
   * `canvas:export-as-image` — rasterizes the *whole* canvas (not just the
   * currently visible viewport) to a PNG and downloads it.
   *
   * Captures the live `.canvas-view__transform-layer` DOM subtree rather than
   * re-deriving a parallel SVG from the document model: EdgeRenderer's Bézier
   * routing, node markdown previews and theme colors would otherwise need a
   * second implementation kept in sync with the real renderer. To capture
   * content outside the currently-visible viewport, the canvas viewport is
   * temporarily switched to a 1:1 framing of all content (restored after
   * capture, in `finally`, along with the selection — cleared first so no
   * selection outline/resize-handle chrome ends up in the exported image).
   *
   * Known gap: LinkNodeRenderer's iframe previews render as blank in the
   * output — cross-origin iframe content can't be read into a canvas by any
   * DOM-to-image approach, this one included.
   */
  const exportAsImage = useCallback(async (): Promise<boolean> => {
    if (!document || !transformLayerRef.current || !containerRef.current) return false
    const bounds = computeContentBounds(document.nodes)
    if (!bounds) {
      showToast('info', 'Canvas ist leer — nichts zu exportieren')
      return false
    }

    const savedViewport = viewport
    const savedSelectedNodeIds = [...selectedNodeIds]
    const savedSelectedEdgeIds = [...selectedEdgeIds]

    const width = Math.max(1, Math.round(bounds.maxX - bounds.minX + EXPORT_PADDING * 2))
    const height = Math.max(1, Math.round(bounds.maxY - bounds.minY + EXPORT_PADDING * 2))

    dispatch({ type: 'DESELECT_ALL' })
    dispatch({
      type: 'SET_VIEWPORT',
      payload: { zoom: 1, x: EXPORT_PADDING - bounds.minX, y: EXPORT_PADDING - bounds.minY },
    })

    try {
      // Let the viewport/selection change above actually paint before
      // capturing. One rAF can still land before layout; two is the
      // conventional "definitely painted" wait.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

      const backgroundColor = getComputedStyle(containerRef.current).backgroundColor || undefined
      const blob = await toBlob(transformLayerRef.current, { width, height, pixelRatio: EXPORT_PIXEL_RATIO, backgroundColor })
      if (!blob) {
        showToast('error', 'Canvas-Export fehlgeschlagen')
        return false
      }

      // `document` above shadows the DOM global inside this component, hence
      // the explicit `window.` qualification for the download-link dance.
      const baseName = (filePath.split('/').pop() ?? 'canvas').replace(/\.canvas$/i, '')
      const url = URL.createObjectURL(blob)
      const a = window.document.createElement('a')
      a.href = url
      a.download = `${baseName}.png`
      window.document.body.appendChild(a)
      a.click()
      window.document.body.removeChild(a)
      URL.revokeObjectURL(url)
      return true
    } catch (err) {
      showToast('error', `Canvas-Export fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`)
      return false
    } finally {
      dispatch({ type: 'SET_VIEWPORT', payload: savedViewport })
      dispatch({ type: 'SELECT_NODES', payload: { nodeIds: savedSelectedNodeIds, additive: false } })
      dispatch({ type: 'SELECT_EDGES', payload: { edgeIds: savedSelectedEdgeIds, additive: true } })
    }
  }, [document, viewport, selectedNodeIds, selectedEdgeIds, dispatch, filePath])

  // Registers this canvas as the target for core commands that need to reach
  // into a live canvas's viewport (only one canvas tab is ever the "active"
  // one a command should affect — same single-active-instance pattern as
  // editor/plugin-extensions.ts's setActiveEditorView).
  useEffect(() => {
    const controller = { jumpToSelectedGroup, exportAsImage }
    setActiveCanvasController(controller)
    return () => clearActiveCanvasController(controller)
  }, [jumpToSelectedGroup, exportAsImage])

  /** Handle context menu action. */
  const handleContextMenuAction = useCallback((action: CanvasContextAction) => {
    setContextMenu(null)

    const addPos = contextMenu ? screenToCanvas(contextMenu.x, contextMenu.y) : { x: 0, y: 0 }

    switch (action) {
      case 'edit-node': {
        // Enter edit mode for the targeted node
        if (contextMenu?.targetNodeId) {
          setEditingMode('content')
          setEditingNodeId(contextMenu.targetNodeId)
        }
        break
      }
      case 'edit-file-path': {
        // Enter path-edit mode for the targeted file node
        if (contextMenu?.targetNodeId) {
          setEditingMode('path')
          setEditingNodeId(contextMenu.targetNodeId)
        }
        break
      }
      case 'add-text': {
        const node: TextNode = { id: generateCanvasId(), type: 'text', x: addPos.x - 100, y: addPos.y - 50, width: 200, height: 100, text: '' }
        dispatch({ type: 'ADD_NODE', payload: { node } })
        break
      }
      case 'add-file': {
        const node: FileNode = { id: generateCanvasId(), type: 'file', x: addPos.x - 100, y: addPos.y - 40, width: 200, height: 80, file: '' }
        dispatch({ type: 'ADD_NODE', payload: { node } })
        break
      }
      case 'add-link': {
        const node: LinkNode = { id: generateCanvasId(), type: 'link', x: addPos.x - 150, y: addPos.y - 110, width: 300, height: 220, url: 'https://' }
        dispatch({ type: 'ADD_NODE', payload: { node } })
        break
      }
      case 'add-group': {
        const node: GroupNode = { id: generateCanvasId(), type: 'group', x: addPos.x - 150, y: addPos.y - 100, width: 300, height: 200, label: 'Gruppe' }
        dispatch({ type: 'ADD_NODE', payload: { node } })
        break
      }
      case 'copy': {
        const selected = document?.nodes.filter((n) => selectedNodeIds.has(n.id)) ?? []
        if (selected.length > 0) {
          clipboardRef.current = selected
          setHasClipboard(true)
        }
        break
      }
      case 'paste': {
        if (clipboardRef.current.length > 0) {
          const offset = 30
          const newIds: string[] = []
          for (const node of clipboardRef.current) {
            const newNode: CanvasNode = { ...node, id: generateCanvasId(), x: addPos.x + offset, y: addPos.y + offset }
            dispatch({ type: 'ADD_NODE', payload: { node: newNode } })
            newIds.push(newNode.id)
          }
          dispatch({ type: 'SELECT_NODES', payload: { nodeIds: newIds } })
        }
        break
      }
      case 'duplicate': {
        const selected = document?.nodes.filter((n) => selectedNodeIds.has(n.id)) ?? []
        const newIds: string[] = []
        for (const node of selected) {
          const newNode: CanvasNode = { ...node, id: generateCanvasId(), x: node.x + 30, y: node.y + 30 }
          dispatch({ type: 'ADD_NODE', payload: { node: newNode } })
          newIds.push(newNode.id)
        }
        if (newIds.length > 0) dispatch({ type: 'SELECT_NODES', payload: { nodeIds: newIds } })
        break
      }
      case 'select-all': {
        if (document) dispatch({ type: 'SELECT_NODES', payload: { nodeIds: document.nodes.map((n) => n.id) } })
        break
      }
      case 'fit-view': {
        fitToView()
        break
      }
      case 'undo': {
        dispatch({ type: 'UNDO' })
        break
      }
      case 'redo': {
        dispatch({ type: 'REDO' })
        break
      }
      case 'delete': {
        const nodeIds = [...selectedNodeIds]
        const edgeIds = [...selectedEdgeIds]
        if (nodeIds.length > 0) dispatch({ type: 'DELETE_NODES', payload: { nodeIds } })
        if (edgeIds.length > 0) dispatch({ type: 'DELETE_EDGES', payload: { edgeIds } })
        break
      }
      case 'color-1':
      case 'color-2':
      case 'color-3':
      case 'color-4':
      case 'color-5':
      case 'color-6': {
        const colorNum = action.replace('color-', '')
        for (const nodeId of selectedNodeIds) {
          dispatch({ type: 'UPDATE_NODE_COLOR', payload: { nodeId, color: colorNum } })
        }
        break
      }
      case 'color-none': {
        for (const nodeId of selectedNodeIds) {
          dispatch({ type: 'UPDATE_NODE_COLOR', payload: { nodeId, color: undefined } })
        }
        break
      }
    }
  }, [contextMenu, screenToCanvas, document, selectedNodeIds, selectedEdgeIds, dispatch, fitToView])

  // ─── Zoom handlers for toolbar ────────────────────────────────────────────

  const handleZoomIn = useCallback(() => {
    const newZoom = Math.min(MAX_ZOOM, viewport.zoom + ZOOM_STEP)
    dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, zoom: newZoom } })
  }, [viewport, dispatch])

  const handleZoomOut = useCallback(() => {
    const newZoom = Math.max(MIN_ZOOM, viewport.zoom - ZOOM_STEP)
    dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, zoom: newZoom } })
  }, [viewport, dispatch])

  // ─── Source view apply handler ────────────────────────────────────────────

  const handleApplySource = useCallback((json: string) => {
    const result = parseCanvas(json)
    if (result.success && result.document) {
      dispatch({ type: 'LOAD_CANVAS', payload: { document: result.document } })
    }
  }, [dispatch])

  // ─── Drag-and-Drop from FileExplorer ──────────────────────────────────────

  const handleDragOver = useCallback((e: React.DragEvent) => {
    // Accept drops with slatebase path data (from FileExplorer)
    if (e.dataTransfer.types.includes('application/x-slatebase-path')) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
      setIsDragOver(true)
    }
  }, [])

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    // Only handle leave for the container itself, not children
    if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOver(false)
    }
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    if (readOnly) return

    const filePath = e.dataTransfer.getData('application/x-slatebase-path')
    const fileType = e.dataTransfer.getData('application/x-slatebase-type')
    if (!filePath) return

    // Convert drop position to canvas coordinates
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const canvasX = (e.clientX - rect.left) / viewport.zoom - viewport.x
    const canvasY = (e.clientY - rect.top) / viewport.zoom - viewport.y

    // Create a FileNode at the drop position
    if (fileType === 'file') {
      const node: FileNode = {
        id: generateCanvasId(),
        type: 'file',
        x: canvasX - 100,
        y: canvasY - 50,
        width: 250,
        height: 150,
        file: filePath,
      }
      dispatch({ type: 'ADD_NODE', payload: { node } })
    }
  }, [readOnly, viewport, dispatch])

  // ─── Node content change handlers ─────────────────────────────────────────

  const handleFilePathChange = useCallback((nodeId: string, newPath: string) => {
    dispatch({ type: 'UPDATE_NODE_FILE', payload: { nodeId, file: newPath } })
  }, [dispatch])

  const handleUrlChange = useCallback((nodeId: string, newUrl: string) => {
    dispatch({ type: 'UPDATE_NODE_URL', payload: { nodeId, url: newUrl } })
  }, [dispatch])

  // Auto fit-to-view on initial load
  const hasFitRef = useRef(false)
  useEffect(() => {
    if (document && document.nodes.length > 0 && !hasFitRef.current) {
      hasFitRef.current = true
      // Defer to allow container to measure
      requestAnimationFrame(() => fitToView())
    }
  }, [document, fitToView])

  // ─── Viewport culling + callbacks (must be above early returns per rules-of-hooks) ─

  const allGroupNodes = document ? document.nodes.filter((n) => n.type === 'group') : []
  const allContentNodes = document ? document.nodes.filter((n) => n.type !== 'group') : []
  const groupNodes = useViewportCulling(allGroupNodes, viewport, containerSize.width, containerSize.height)
  const contentNodes = useViewportCulling(allContentNodes, viewport, containerSize.width, containerSize.height)

  /** Minimap navigation handler. */
  const handleMinimapNavigate = useCallback((x: number, y: number) => {
    dispatch({ type: 'SET_VIEWPORT', payload: { ...viewport, x, y } })
  }, [viewport, dispatch])

  /** Edge context menu handlers. */
  const handleEdgeContextMenu = useCallback((edgeId: string, x: number, y: number) => {
    const edge = document?.edges.find((e) => e.id === edgeId)
    if (edge) setEdgeContextMenu({ edge, x, y })
  }, [document])

  const handleEdgeUpdateLabel = useCallback((edgeId: string, label: string) => {
    dispatch({ type: 'UPDATE_EDGE_LABEL', payload: { edgeId, label } })
  }, [dispatch])

  const handleEdgeUpdateArrows = useCallback((edgeId: string, fromEnd: 'none' | 'arrow' | undefined, toEnd: 'none' | 'arrow' | undefined) => {
    dispatch({ type: 'UPDATE_EDGE_ARROWS', payload: { edgeId, fromEnd, toEnd } })
  }, [dispatch])

  const handleEdgeDelete = useCallback((edgeId: string) => {
    dispatch({ type: 'DELETE_EDGES', payload: { edgeIds: [edgeId] } })
  }, [dispatch])

  // ─── Parse Error ──────────────────────────────────────────────────────────

  if (parseError) {
    return (
      <div className="canvas-view canvas-view--error">
        <div className="canvas-view__error-content">
          <h3>{t('canvasUi.loadFailed')}</h3>
          <p className="canvas-view__error-message">{parseError}</p>
          <p className="canvas-view__error-hint">{t('canvasUi.loadFailedHint')}</p>
        </div>
      </div>
    )
  }

  if (!document) {
    return (
      <div className="canvas-view canvas-view--loading">
        <span className="app-loading-spinner" aria-hidden="true" />
        <span>{t('canvasUi.loading')}</span>
      </div>
    )
  }

  // ─── Render ───────────────────────────────────────────────────────────────

  const transform = `scale(${viewport.zoom}) translate(${viewport.x}px, ${viewport.y}px)`
  const cursorClass = isPanning ? 'canvas-view--panning' : spaceHeld ? 'canvas-view--pan-ready' : ''

  return (
    <div className="canvas-view__wrapper">
      {/* Enhanced Toolbar */}
      <CanvasToolbar
        zoom={viewport.zoom}
        dirty={dirty}
        readOnly={readOnly}
        showGrid={showGrid}
        showMinimap={showMinimap}
        canUndo={state.undoStack.length > 0}
        canRedo={state.redoStack.length > 0}
        viewMode={viewMode}
        onAddText={() => addNodeAtCenter('text')}
        onAddFile={() => addNodeAtCenter('file')}
        onAddLink={() => addNodeAtCenter('link')}
        onAddGroup={() => addNodeAtCenter('group')}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onFitView={fitToView}
        onToggleGrid={() => setShowGrid(!showGrid)}
        onToggleMinimap={() => setShowMinimap(!showMinimap)}
        onUndo={() => dispatch({ type: 'UNDO' })}
        onRedo={() => dispatch({ type: 'REDO' })}
        onSave={() => void save()}
        onSetViewMode={setViewMode}
      />

      {/* Source View Mode */}
      {viewMode === 'source' && document && (
        <CanvasSourceView
          document={document}
          readOnly={readOnly}
          onApplySource={handleApplySource}
        />
      )}

      {/* Visual Canvas (hidden in source mode) */}
      {viewMode === 'visual' && (
        <>
          {/* Canvas container */}
          <div
            ref={containerRef}
            className={`canvas-view ${cursorClass} ${isDragOver ? 'canvas-view--drag-over' : ''}`}
            onWheel={handleWheel}
            onMouseDown={handleMouseDown}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            {...longPress}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerUp={onCanvasPointerUp}
            onPointerCancel={onCanvasPointerCancel}
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            tabIndex={0}
            role="application"
            aria-label={t('canvasUi.canvasView')}
          >
            {/* Grid background */}
            {showGrid && (
              <svg className="canvas-view__grid" aria-hidden="true">
                <defs>
                  <pattern
                    id="canvas-grid"
                    width={GRID_SIZE * viewport.zoom}
                    height={GRID_SIZE * viewport.zoom}
                    patternUnits="userSpaceOnUse"
                    x={(viewport.x * viewport.zoom) % (GRID_SIZE * viewport.zoom)}
                    y={(viewport.y * viewport.zoom) % (GRID_SIZE * viewport.zoom)}
                  >
                    <circle
                      cx={GRID_SIZE * viewport.zoom / 2}
                      cy={GRID_SIZE * viewport.zoom / 2}
                      r="1"
                      className="canvas-view__grid-dot"
                    />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#canvas-grid)" />
              </svg>
            )}

            {/* Transformed content layer */}
            <div ref={transformLayerRef} className="canvas-view__transform-layer" style={{ transform }}>
              {/* SVG layer for edges */}
              <EdgeRenderer
                edges={document.edges}
                nodes={document.nodes}
                selectedEdgeIds={selectedEdgeIds}
                onSelectEdge={(edgeId, additive) => dispatch({ type: 'SELECT_EDGES', payload: { edgeIds: [edgeId], additive } })}
                onEdgeContextMenu={readOnly ? undefined : handleEdgeContextMenu}
                readOnly={readOnly}
              />

              {/* Group nodes (below content nodes) */}
              {groupNodes.map((node) => (
                node.type === 'group' && (
                  <GroupNodeRenderer
                    key={node.id}
                    node={node}
                    selected={selectedNodeIds.has(node.id)}
                    onSelect={(additive) => dispatch({ type: 'SELECT_NODES', payload: { nodeIds: [node.id], additive } })}
                    readOnly={readOnly}
                  />
                )
              ))}

              {/* Content nodes */}
              {contentNodes.map((node) => {
                switch (node.type) {
                  case 'text':
                    return (
                      <TextNodeRenderer
                        key={node.id}
                        node={node}
                        vaultId={vaultId}
                        selected={selectedNodeIds.has(node.id)}
                        onSelect={(additive) => dispatch({ type: 'SELECT_NODES', payload: { nodeIds: [node.id], additive } })}
                        onTextChange={(text) => dispatch({ type: 'UPDATE_NODE_TEXT', payload: { nodeId: node.id, text } })}
                        directoryTree={directoryTree}
                        readOnly={readOnly}
                        token={token}
                        editing={editingNodeId === node.id}
                        onEditEnd={() => setEditingNodeId(null)}
                      />
                    )
                  case 'file':
                    return (
                      <FileNodeRenderer
                        key={node.id}
                        node={node}
                        selected={selectedNodeIds.has(node.id)}
                        onSelect={(additive) => dispatch({ type: 'SELECT_NODES', payload: { nodeIds: [node.id], additive } })}
                        onFileOpen={onFileOpen}
                        onFilePathChange={(newPath) => handleFilePathChange(node.id, newPath)}
                        onFileSave={onFileSave}
                        directoryTree={directoryTree}
                        readOnly={readOnly}
                        editing={editingNodeId === node.id}
                        editPath={editingMode === 'path'}
                        onEditEnd={() => { setEditingNodeId(null); setEditingMode('content') }}
                        vaultId={vaultId}
                      />
                    )
                  case 'link':
                    return (
                      <LinkNodeRenderer
                        key={node.id}
                        node={node}
                        selected={selectedNodeIds.has(node.id)}
                        onSelect={(additive) => dispatch({ type: 'SELECT_NODES', payload: { nodeIds: [node.id], additive } })}
                        onUrlChange={(newUrl) => handleUrlChange(node.id, newUrl)}
                        readOnly={readOnly}
                        editing={editingNodeId === node.id}
                        onEditEnd={() => setEditingNodeId(null)}
                      />
                    )
                  default:
                    return null
                }
              })}
            </div>
          </div>

          {/* Minimap */}
          <CanvasMinimap
            nodes={document.nodes}
            viewport={viewport}
            containerWidth={containerSize.width}
            containerHeight={containerSize.height}
            onNavigate={handleMinimapNavigate}
            visible={showMinimap}
          />

          {/* Edge Context Menu */}
          {edgeContextMenu && (
            <EdgeContextMenu
              edge={edgeContextMenu.edge}
              position={{ x: edgeContextMenu.x, y: edgeContextMenu.y }}
              onClose={() => setEdgeContextMenu(null)}
              onUpdateLabel={handleEdgeUpdateLabel}
              onUpdateArrows={handleEdgeUpdateArrows}
              onDelete={handleEdgeDelete}
            />
          )}

          {/* Canvas Context Menu */}
          {contextMenu && (() => {
            const targetNode = contextMenu.targetNodeId
              ? document.nodes.find((n) => n.id === contextMenu.targetNodeId)
              : undefined
            const targetIsMarkdownFile = targetNode?.type === 'file'
              && /\.(md|markdown)$/i.test(targetNode.file)
            return (
              <CanvasContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                targetNodeId={contextMenu.targetNodeId}
                targetIsMarkdownFile={targetIsMarkdownFile}
                readOnly={readOnly}
                canUndo={state.undoStack.length > 0}
                canRedo={state.redoStack.length > 0}
                canPaste={hasClipboard}
                hasSelection={selectedNodeIds.size > 0 || selectedEdgeIds.size > 0}
                onClose={() => setContextMenu(null)}
                onAction={handleContextMenuAction}
              />
            )
          })()}
        </>
      )}
    </div>
  )
}
