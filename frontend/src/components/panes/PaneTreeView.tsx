import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Dispatch } from 'react'
import type { PaneTree, PaneTreeNode, PaneNode, SplitNode, PaneTreeAction, SplitDirection } from '../../state/paneTreeState'
import { PaneSplitHandle } from './PaneSplitHandle'
import { TAB_DRAG_MIME } from '../TabBar'
import { warnLog } from '../../plugins/compat/log'
import './panes.css'

interface PaneTreeViewProps {
  tree: PaneTree
  dispatch: Dispatch<PaneTreeAction>
  /**
   * Renders the CONTENT of a single pane (its tab bar + tab content). Injected
   * by the host so this component stays free of the tab/provider wiring and
   * remains testable in isolation. `isActive` lets the host mark the active
   * pane; `onFocus` must be called when the pane gains focus.
   */
  renderPane: (pane: PaneNode, isActive: boolean, onFocus: () => void) => ReactNode
  /** Accessible label template for resize handles (e.g. "Resize pane"). */
  resizeLabel: string
  /**
   * Produces a stable id for a pane created by an edge-drop split. Injected so
   * id generation stays with the host (deterministic in tests). Omit to disable
   * edge-drop splitting (the component then renders no edge zones).
   */
  generatePaneId?: () => string
}

/** Recursively render the pane tree into nested flex containers. */
export function PaneTreeView({ tree, dispatch, renderPane, resizeLabel, generatePaneId }: PaneTreeViewProps) {
  const tabDrag = useTabDrag()
  const renderNode = (node: PaneTreeNode): ReactNode => {
    if (node.kind === 'pane') {
      const isActive = node.id === tree.activePaneId
      return (
        <PaneLeaf
          key={node.id}
          pane={node}
          isActive={isActive}
          onFocus={() => dispatch({ type: 'FOCUS_PANE', payload: { paneId: node.id } })}
          renderPane={renderPane}
          dispatch={dispatch}
          // Drop zones overlay the pane content, so they exist only while a
          // tab drag is in flight — never for clicks.
          {...(tabDrag && generatePaneId && { generatePaneId })}
          acceptsMove={tabDrag !== null && tree.root.kind === 'split' && tabDrag.sourcePaneId !== node.id}
        />
      )
    }
    return <SplitContainer key={node.id} split={node} dispatch={dispatch} renderNode={renderNode} resizeLabel={resizeLabel} />
  }

  return <div className="pane-tree-root">{renderNode(tree.root)}</div>
}

/** Read the `{ paneId, tabId }` payload of a tab drag, or null (with a warning if it is broken). */
function readTabPayload(dataTransfer: DataTransfer): { paneId: string; tabId: string } | null {
  const raw = dataTransfer.getData(TAB_DRAG_MIME)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { paneId?: unknown; tabId?: unknown }
    if (typeof parsed.paneId === 'string' && typeof parsed.tabId === 'string') {
      return { paneId: parsed.paneId, tabId: parsed.tabId }
    }
  } catch { /* reported below */ }
  warnLog(`[Panes] Ignored a tab drop with an unreadable payload: ${raw}`)
  return null
}

/**
 * Set while a tab drag (payload `TAB_DRAG_MIME`) is in flight anywhere in the
 * document; `sourcePaneId` is the pane it started in. `dragstart` is watched
 * in the bubble phase, after the tab bar has set the payload. `dragend`/`drop`
 * are watched in the capture phase because tab bars and edge zones stop `drop`
 * propagation; `drop` is needed too since
 * `dragend` never fires when the move unmounts the dragged tab element.
 * Both updates are deferred to a task: mutating the DOM inside `dragstart` can
 * make Chrome abort the drag, and a capture-phase `drop` must not unmount the
 * edge zone before its own handler runs.
 */
function useTabDrag(): { sourcePaneId: string | null } | null {
  const [drag, setDrag] = useState<{ sourcePaneId: string | null } | null>(null)
  useEffect(() => {
    const onStart = (e: DragEvent): void => {
      if (!e.dataTransfer?.types.includes(TAB_DRAG_MIME)) return
      // The payload is only readable now and on drop, not during dragover.
      const sourcePaneId = readTabPayload(e.dataTransfer)?.paneId ?? null
      setTimeout(() => setDrag({ sourcePaneId }), 0)
    }
    const onEnd = (): void => { setTimeout(() => setDrag(null), 0) }
    document.addEventListener('dragstart', onStart)
    document.addEventListener('dragend', onEnd, true)
    document.addEventListener('drop', onEnd, true)
    return () => {
      document.removeEventListener('dragstart', onStart)
      document.removeEventListener('dragend', onEnd, true)
      document.removeEventListener('drop', onEnd, true)
    }
  }, [])
  return drag
}

interface PaneLeafProps {
  pane: PaneNode
  isActive: boolean
  onFocus: () => void
  renderPane: PaneTreeViewProps['renderPane']
  dispatch: Dispatch<PaneTreeAction>
  /** Set only while a tab drag is in flight; enables the edge-drop zones. */
  generatePaneId?: () => string
  /** A tab from another pane is being dragged: the pane's middle takes it. */
  acceptsMove: boolean
}

/** Which edge a tab-drag is hovering, for the split-on-drop preview. */
type DropEdge = 'left' | 'right' | 'top' | 'bottom'
type DropTarget = DropEdge | 'center'

const EDGE_SPLIT: Record<DropEdge, { direction: SplitDirection; before: boolean }> = {
  left: { direction: 'horizontal', before: true },
  right: { direction: 'horizontal', before: false },
  top: { direction: 'vertical', before: true },
  bottom: { direction: 'vertical', before: false },
}

function PaneLeaf({ pane, isActive, onFocus, renderPane, dispatch, generatePaneId, acceptsMove }: PaneLeafProps) {
  const [hoverTarget, setHoverTarget] = useState<DropTarget | null>(null)

  const onDrop = (e: React.DragEvent, target: DropTarget): void => {
    e.preventDefault()
    e.stopPropagation()
    setHoverTarget(null)
    const payload = readTabPayload(e.dataTransfer)
    if (!payload || !generatePaneId) return
    const { paneId: fromPaneId, tabId } = payload
    if (target === 'center') {
      dispatch({ type: 'MOVE_TAB_TO_PANE', payload: { fromPaneId, toPaneId: pane.id, tabId } })
      return
    }
    dispatch({
      type: 'SPLIT_PANE_WITH_TAB',
      payload: { paneId: pane.id, fromPaneId, newPaneId: generatePaneId(), tabId, ...EDGE_SPLIT[target] },
    })
  }

  // The center comes first so the edge zones lie on top of it.
  const targets: DropTarget[] = [...(acceptsMove ? ['center' as const] : []), 'left', 'right', 'top', 'bottom']

  return (
    <div
      className={`pane-leaf${isActive ? ' pane-leaf--active' : ''}`}
      // `data-pane-id` lets directional-focus commands map a live DOM rect back
      // to a pane id (see pane-focus-direction.ts).
      data-pane-id={pane.id}
      // Focus bubbles up from the tab bar / editor; a click anywhere in the
      // pane also claims focus. Capture phase so it runs before inner handlers.
      onMouseDownCapture={onFocus}
      onFocusCapture={onFocus}
    >
      {renderPane(pane, isActive, onFocus)}
      {/* Drop zones, rendered only during a tab drag: the edges split the
          pane, the center moves the tab here. The pane's tab bar stays above
          them (panes.css) so it keeps receiving drops itself. */}
      {generatePaneId && targets.map((target) => (
        <div
          key={target}
          className={`pane-drop-edge pane-drop-edge--${target}${hoverTarget === target ? ' pane-drop-edge--active' : ''}`}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(TAB_DRAG_MIME)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = 'move'
            setHoverTarget(target)
          }}
          onDragLeave={() => setHoverTarget((cur) => (cur === target ? null : cur))}
          onDrop={(e) => onDrop(e, target)}
        />
      ))}
    </div>
  )
}

interface SplitContainerProps {
  split: SplitNode
  dispatch: Dispatch<PaneTreeAction>
  renderNode: (node: PaneTreeNode) => ReactNode
  resizeLabel: string
}

function SplitContainer({ split, dispatch, renderNode, resizeLabel }: SplitContainerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const isHorizontal = split.direction === 'horizontal'

  // Getter, not a render-time read: the ref is measured only when a drag starts
  // (inside the handle's mouse handler), never during render — satisfies the
  // react-hooks/refs rule and always reflects the live size.
  const getAxisLength = (): number => {
    const el = containerRef.current
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return isHorizontal ? rect.width : rect.height
  }

  const children: ReactNode[] = []
  split.children.forEach((child, i) => {
    children.push(
      <div
        key={`cell-${i}`}
        className="pane-split-cell"
        style={{ flexGrow: split.sizes[i] ?? 1, flexBasis: 0 }}
      >
        {renderNode(child)}
      </div>,
    )
    // A handle sits between adjacent children (not after the last).
    if (i < split.children.length - 1) {
      children.push(
        <PaneSplitHandle
          key={`handle-${i}`}
          direction={split.direction}
          ratio={split.sizes[i] ?? 0.5}
          getAxisLengthPx={getAxisLength}
          onResize={(ratio) => dispatch({ type: 'RESIZE_SPLIT', payload: { splitId: split.id, childIndex: i, ratio } })}
          label={resizeLabel}
        />,
      )
    }
  })

  return (
    <div ref={containerRef} className={`pane-split pane-split--${split.direction}`} data-split-id={split.id}>
      {children}
    </div>
  )
}
