import { useEffect, useRef, useState, useCallback, useMemo } from 'react'
import { showHoverPreview, hideHoverPreview } from './hoverPreviewTrigger'
import { forceSimulation, forceLink, forceManyBody, forceCenter, forceCollide } from 'd3-force'
import type { SimulationNodeDatum, SimulationLinkDatum } from 'd3-force'
import { useAppContext } from '../state'
import { useTabContext } from '../state/tabContext'
import { openTab } from '../state/tabActions'
import { onRealtimeVaultChange } from '../state/realtimeVaultBridge'
import { useTranslation } from '../i18n'
import type { GraphData, GraphNode, GraphMeta } from '../types'
import { truncateLabel, clampZoom, computeNodeSize, filterNodes } from './graph-utils'
import {
  TIMELAPSE_STEPS, collectCreationTimes, computeVisibleNodeIds, consumeGraphTimelapseRequest,
  getTimelapseRange, onGraphTimelapseRequest,
} from './graph-timelapse'
import { filterToNeighborhood } from './local-graph-utils'
import { loadGraphConfig, saveGraphConfig, resetGraphConfig } from './graph-config'
import { onGraphChange, getGraphValue } from '../state/vaultGraphStore'
import { applyGraphFileFilter, fetchSearchMatches, parseColorGroups, resolveGroupColors } from './graph-file-filter'
import type { GraphConfig } from './graph-config'
import { GraphSettingsPanel } from './GraphSettingsPanel'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { buildTFileFromPath } from '../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { registerGraphHost, type GraphEngine, type GraphNodeKind } from '../plugins/compat/graph-engine'
import { revealInExplorer, renameInExplorer, deleteInExplorer } from '../state/fileNavigation'
import { RefreshCw, Search, Minus, Plus, FileText, FolderOpen, Pencil, Trash2, Play, Pause, X } from 'lucide-react'
import { useLongPress } from '../hooks/useLongPress'
import { warnFailure } from '../utils/reportFailure'

/** Debounce delay for local-graph refetch triggered by remote vault changes. */
const LOCAL_GRAPH_REFRESH_DEBOUNCE_MS = 1000

/**
 * Props for the GraphView component.
 */
interface GraphViewProps {
  vaultId: string
  /**
   * When set, renders a Lokaler_Graph — the full graph filtered down to this
   * note's N-hop neighborhood — instead of the full vault-wide graph.
   */
  localGraphCenterPath?: string
}

/** Internal simulation node with position data. */
interface SimNode extends SimulationNodeDatum {
  id: string
  path: string | undefined
  label: string
  exists: boolean
  type: string
  radius: number
  connections: number
}

/** graph.json's filter and colour-group values (colour groups as JSON, so they compare by value). */
function readFileFilter() {
  return {
    search: getGraphValue('search'),
    hideUnresolved: getGraphValue('hideUnresolved'),
    showAttachments: getGraphValue('showAttachments'),
    showOrphans: getGraphValue('showOrphans'),
    colorGroups: JSON.stringify(getGraphValue('colorGroups')),
  }
}

/** The part of a mouse event the node handlers use; both React's and the DOM's event satisfy it. */
type NodePointerEvent = Pick<MouseEvent, 'stopPropagation' | 'preventDefault' | 'clientX' | 'clientY'>

/** Obsidian's node type string for a graph node (`''` = an existing note). */
function nodeKindOf(node: SimNode): GraphNodeKind {
  if (node.type === 'tag') return 'tag'
  if (node.type === 'property') return 'property'
  if (!node.exists) return 'unresolved'
  return (node.path ?? node.id).toLowerCase().endsWith('.md') ? '' : 'attachment'
}

/** Internal simulation link. */
interface SimLink extends SimulationLinkDatum<SimNode> {
  source: SimNode | string
  target: SimNode | string
}

/**
 * GraphView renders the knowledge graph as an interactive SVG visualization
 * using d3-force for layout. Fetches graph data from the API on mount and
 * vault change.
 *
 * Features:
 * - Force-directed layout with charge repulsion and link attraction
 * - Node size proportional to connections
 * - Labels with truncation at 30 chars
 * - Visual distinction for unresolved links (exists=false)
 * - Zoom via mouse wheel, clamped to [0.1, 5.0]
 * - Pan via mouse drag on background
 * - Touch: one-finger pan / node drag, two-finger pinch zoom
 * - Node drag with position fixing; double-click to release
 * - Hover: tooltip + highlight direct connections, dim others
 * - Click: open existing file in tab; no action for unresolved
 * - Search: case-insensitive substring filter, max 10 suggestions, center + highlight on select
 * - Loading indicator, error state with retry, empty state
 * - All colors via CSS Custom Properties
 *
 * Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 9.1, 9.2, 9.3, 9.4, 9.5
 */
export function GraphView({ vaultId, localGraphCenterPath }: GraphViewProps) {
  const longPress = useLongPress()
  const { apiClient, dispatch: appDispatch } = useAppContext()
  const { tabDispatch } = useTabContext()
  const { t } = useTranslation()

  const isLocalGraph = localGraphCenterPath !== undefined

  const svgRef = useRef<SVGSVGElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [graphData, setGraphData] = useState<GraphData | null>(null)
  const [nodes, setNodes] = useState<SimNode[]>([])
  const [links, setLinks] = useState<SimLink[]>([])
  const [dimensions, setDimensions] = useState({ width: 800, height: 600 })

  // Graph config state (persisted in localStorage)
  const [config, setConfig] = useState<GraphConfig>(() => loadGraphConfig())
  const [meta, setMeta] = useState<GraphMeta | null>(null)

  // The forces and the tag switch are the vault's (graph.json): follow a change made elsewhere
  // (Obsidian, a sync, another user) while the graph is open.
  // graph.json's filter and colour-group options (Obsidian's `search`, `hideUnresolved`,
  // `showAttachments`, `showOrphans`, `colorGroups`), read again whenever the file changes.
  const [fileFilter, setFileFilter] = useState(readFileFilter)
  useEffect(() => onGraphChange(() => { setConfig(loadGraphConfig()); setFileFilter(readFileFilter()) }), [])
  /** Bumped by `engine.updateSearch()`: re-runs the search and colour-group queries. */
  const [searchTick, setSearchTick] = useState(0)
  const [searchMatches, setSearchMatches] = useState<ReadonlySet<string> | null>(null)
  const [groupColors, setGroupColors] = useState<ReadonlyMap<string, string>>(new Map())

  // Lokaler_Graph: the note currently centered on. Initialized from the prop
  // (the note the tab was opened for) but can move independently afterwards
  // via search-select (Requirement 1.8) without changing the tab identity.
  const [centerPath, setCenterPath] = useState<string | undefined>(localGraphCenterPath)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCenterPath(localGraphCenterPath)
  }, [localGraphCenterPath])
  /** Set when the Zentrums-Notiz was deleted while its Lokaler_Graph was open (Requirement 1.12) — non-retryable. */
  const [centerDeletedPath, setCenterDeletedPath] = useState<string | null>(null)

  // Zoom and pan state
  const [zoom, setZoom] = useState(1)
  const [panX, setPanX] = useState(0)
  const [panY, setPanY] = useState(0)

  /** Sets the view and mirrors it into viewRef so pointer handlers firing before the next render see it. */
  const applyView = useCallback((patch: Partial<{ zoom: number; panX: number; panY: number }>) => {
    viewRef.current = { ...viewRef.current, ...patch }
    if (patch.zoom !== undefined) setZoom(patch.zoom)
    if (patch.panX !== undefined) setPanX(patch.panX)
    if (patch.panY !== undefined) setPanY(patch.panY)
  }, [])

  // Interaction state refs (avoid re-renders during drag/pan)
  const isPanningRef = useRef(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const panOffsetRef = useRef({ x: 0, y: 0 })
  // Latest view, readable from pointer handlers that fire before React re-renders.
  const viewRef = useRef({ zoom: 1, panX: 0, panY: 0 })

  const isDraggingRef = useRef(false)
  const dragNodeRef = useRef<SimNode | null>(null)
  const dragStartRef = useRef({ x: 0, y: 0 })
  /** Tracks whether a drag actually moved (to suppress click after drag). */
  const didDragRef = useRef(false)
  const touchPointersRef = useRef(new Map<number, { x: number; y: number }>())
  const pinchRef = useRef<{ ids: [number, number]; dist: number; zoom: number; anchor: { x: number; y: number } } | null>(null)

  // Hovered node for highlighting
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)

  // Search state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<GraphNode[]>([])
  const [showDropdown, setShowDropdown] = useState(false)
  const [highlightedSearchNodeId, setHighlightedSearchNodeId] = useState<string | null>(null)
  const [clickedHighlightId, setClickedHighlightId] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)

  const simulationRef = useRef<ReturnType<typeof forceSimulation<SimNode>> | null>(null)

  /**
   * Fetches graph data from the API with current config options.
   */
  const fetchGraph = useCallback(async () => {
    if (!apiClient) return

    setLoading(true)
    setError(null)

    try {
      const options = {
        includeTags: config.nodes.showTags || undefined,
        includeProperties: config.nodes.showProperties && config.nodes.selectedPropertyKeys.length > 0
          ? config.nodes.selectedPropertyKeys
          : undefined,
      }
      const data = await apiClient.getGraph(vaultId, options)
      setGraphData(data)
    } catch (err: unknown) {
      const message =
        err !== null && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : t('common.error')
      setError(message)
    } finally {
      setLoading(false)
    }
  }, [apiClient, vaultId, t, config.nodes.showTags, config.nodes.showProperties, config.nodes.selectedPropertyKeys])

  // Fetch graph data on mount and vault change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void fetchGraph()
  }, [fetchGraph])

  /**
   * Lokaler_Graph: the full graph response filtered to the neighborhood of
   * `centerPath`. Purely client-side — no extra server round-trip (Requirement 1.3).
   * Falls back to the unfiltered `graphData` for the vault-wide graph.
   */
  const filteredData = useMemo<GraphData | null>(() => (graphData
    ? applyGraphFileFilter(graphData, {
      hideUnresolved: fileFilter.hideUnresolved,
      showAttachments: fileFilter.showAttachments,
      showOrphans: fileFilter.showOrphans,
      searchMatches,
    })
    : null), [graphData, fileFilter.hideUnresolved, fileFilter.showAttachments, fileFilter.showOrphans, searchMatches])

  // graph.json `search` and `colorGroups` queries: run through Slatebase's search, again when the
  // graph data, the queries or `engine.updateSearch()` ask for it. A failure keeps the graph
  // unfiltered/uncoloured and says so; a query that hits the search limit is reported too.
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    const query = fileFilter.search.trim()
    const groups = parseColorGroups(JSON.parse(fileFilter.colorGroups) as unknown)
    void (async () => {
      try {
        const [matches, colors] = await Promise.all([
          query ? fetchSearchMatches(apiClient, vaultId, query) : Promise.resolve(null),
          groups.length > 0 ? resolveGroupColors(apiClient, vaultId, groups) : Promise.resolve(null),
        ])
        if (cancelled) return
        setSearchMatches(matches ? matches.paths : null)
        setGroupColors(colors ? colors.colors : new Map())
        if (matches?.truncated || colors?.truncated) {
          console.warn('[GraphView] A graph search or colour-group query hit the search limit; the graph shows only the notes found so far.')
        }
      } catch (err) {
        if (cancelled) return
        setSearchMatches(null)
        setGroupColors(new Map())
        warnFailure('graph search filter', err)
      }
    })()
    return () => { cancelled = true }
  }, [apiClient, vaultId, fileFilter.search, fileFilter.colorGroups, searchTick, graphData])

  const displayData = useMemo<GraphData | null>(() => {
    if (!filteredData) return null
    if (!isLocalGraph || centerPath === undefined) return filteredData

    const filtered = filterToNeighborhood(filteredData, centerPath, config.localGraph.hops)
    if (filtered.nodes.length > 0) return filtered

    // The center note has no links at all, so it never appears as a node in
    // the full-graph response — synthesize a standalone node (Requirement 1.10).
    return {
      nodes: [{ id: centerPath, type: 'file', path: centerPath, label: truncateLabel(centerPath), exists: true }],
      edges: [],
    }
  }, [filteredData, isLocalGraph, centerPath, config.localGraph.hops])

  // Time-lapse: replays the vault-wide graph by file creation date. Nodes stay in
  // the simulation and are only hidden, so the layout does not jump on every step.
  const [timelapse, setTimelapse] = useState<{
    times: Map<string, number>; start: number; end: number; cutoff: number; playing: boolean
  } | null>(null)
  const [timelapseError, setTimelapseError] = useState(false)

  const timelapseLoadingRef = useRef(false)

  const startTimelapse = useCallback(async () => {
    if (!apiClient || isLocalGraph || timelapseLoadingRef.current) return
    timelapseLoadingRef.current = true
    setTimelapseError(false)
    try {
      const times = collectCreationTimes(await apiClient.fetchVaultTree(vaultId))
      const range = getTimelapseRange(times)
      if (!range) { setTimelapseError(true); return }
      setTimelapse({ times, start: range.start, end: range.end, cutoff: range.start, playing: true })
    } catch {
      setTimelapseError(true)
    } finally {
      timelapseLoadingRef.current = false
    }
  }, [apiClient, vaultId, isLocalGraph])

  // A time-lapse belongs to one vault's creation dates and to the vault-wide graph.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTimelapse(null)
  }, [vaultId, isLocalGraph])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (consumeGraphTimelapseRequest()) void startTimelapse()
    return onGraphTimelapseRequest(() => { if (consumeGraphTimelapseRequest()) void startTimelapse() })
  }, [startTimelapse])

  useEffect(() => {
    if (!timelapse?.playing) return
    const step = Math.max(1, (timelapse.end - timelapse.start) / TIMELAPSE_STEPS)
    const timer = setInterval(() => {
      setTimelapse((prev) => {
        if (!prev?.playing) return prev
        const cutoff = Math.min(prev.end, prev.cutoff + step)
        return { ...prev, cutoff, playing: cutoff < prev.end }
      })
    }, 120)
    return () => clearInterval(timer)
  }, [timelapse?.playing, timelapse?.start, timelapse?.end])

  const timelapseVisible = useMemo(
    () => (timelapse && displayData ? computeVisibleNodeIds(displayData, timelapse.times, timelapse.cutoff) : null),
    [timelapse, displayData],
  )

  // Lokaler_Graph: live-update on remote vault changes (Requirement 1.11) and
  // detect deletion of the Zentrums-Notiz itself (Requirement 1.12).
  useEffect(() => {
    if (!isLocalGraph) return

    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    const unsubscribe = onRealtimeVaultChange((event) => {
      if (event.vaultId !== vaultId) return
      if (event.action !== 'saved' && event.action !== 'renamed' && event.action !== 'deleted') return

      if (event.action === 'deleted' && event.path === centerPath) {
        setCenterDeletedPath(centerPath)
        return
      }

      if (refreshTimer !== null) clearTimeout(refreshTimer)
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        void fetchGraph()
      }, LOCAL_GRAPH_REFRESH_DEBOUNCE_MS)
    })

    return () => {
      unsubscribe()
      if (refreshTimer !== null) clearTimeout(refreshTimer)
    }
  }, [isLocalGraph, vaultId, centerPath, fetchGraph])

  // Observe container size for responsive SVG
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry) {
        setDimensions({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        })
      }
    })

    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  // Build simulation nodes/links and run d3-force when graphData or dimensions change
  useEffect(() => {
    if (simulationRef.current) {
      simulationRef.current.stop()
      simulationRef.current = null
    }

    if (!displayData || displayData.nodes.length === 0) {
      setNodes([]) // eslint-disable-line react-hooks/set-state-in-effect
      setLinks([])
      return
    }

    // Count connections per node
    const connectionCount = new Map<string, number>()
    for (const node of displayData.nodes) {
      connectionCount.set(node.id, 0)
    }
    for (const edge of displayData.edges) {
      connectionCount.set(edge.source, (connectionCount.get(edge.source) ?? 0) + 1)
      connectionCount.set(edge.target, (connectionCount.get(edge.target) ?? 0) + 1)
    }

    const maxConnections = Math.max(...Array.from(connectionCount.values()), 0)

    // Create simulation nodes
    const simNodes: SimNode[] = displayData.nodes.map((node) => {
      const connections = connectionCount.get(node.id) ?? 0
      // Tag/Property nodes have smaller base radius
      const baseRadius = (node.type === 'tag' || node.type === 'property')
        ? Math.max(3, computeNodeSize(connections, maxConnections) * 0.6)
        : computeNodeSize(connections, maxConnections)
      return {
        id: node.id,
        path: node.path,
        label: node.label,
        exists: node.exists,
        type: node.type ?? 'file',
        radius: baseRadius,
        connections,
      }
    })

    // Create simulation links
    const nodeMap = new Map(simNodes.map((n) => [n.id, n]))
    const simLinks: SimLink[] = displayData.edges
      .filter((edge) => nodeMap.has(edge.source) && nodeMap.has(edge.target))
      .map((edge) => ({
        source: edge.source,
        target: edge.target,
      }))

    // Initialize state
    setNodes(simNodes)  
    setLinks(simLinks)  

    // Run d3-force simulation
    const simulation = forceSimulation<SimNode>(simNodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(simLinks)
          .id((d) => d.id)
          .distance(config.layout.linkDistance)
          .strength(config.layout.linkStrength),
      )
      .force('charge', forceManyBody<SimNode>().strength(-config.layout.repulsion))
      .force('center', forceCenter(dimensions.width / 2, dimensions.height / 2).strength(config.layout.centerGravity))
      .force('collide', forceCollide<SimNode>().radius((d) => d.radius + 2))
      .alpha(1)
      .alphaDecay(0.02)

    simulation.on('tick', () => {
      // Force re-render by creating new array references
      setNodes([...simNodes])
      setLinks([...simLinks])
    })

    simulationRef.current = simulation

    return () => {
      simulation.stop()
    }
  }, [displayData, dimensions.width, dimensions.height])

  /**
   * Converts screen coordinates to SVG coordinates accounting for pan and zoom.
   */
  const screenToSvg = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current
      if (!svg) return { x: 0, y: 0 }
      const rect = svg.getBoundingClientRect()
      const x = (clientX - rect.left - panX) / zoom
      const y = (clientY - rect.top - panY) / zoom
      return { x, y }
    },
    [panX, panY, zoom],
  )

  /**
   * Handles mouse wheel for zoom, clamped to [0.1, 5.0].
   * Attached via useEffect with { passive: false } to allow preventDefault.
   * Re-attaches after loading completes (SVG is conditionally rendered).
   * Validates: Requirement 5.1
   */
  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault()
      const delta = e.deltaY > 0 ? -0.1 : 0.1
      applyView({ zoom: clampZoom(viewRef.current.zoom, delta) })
    }

    svg.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      svg.removeEventListener('wheel', handleWheel)
    }
  }, [loading, applyView])

  /**
   * Handles mouse down on SVG background to start panning.
   * Also handles mouse down on nodes to start dragging.
   * Validates: Requirements 5.2, 5.3
   */
  const handleMouseDown = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      // Only handle left mouse button
      if (e.button !== 0) return

      // Check if the click target is a node (circle element with data-node-id)
      const target = e.target as Element
      const nodeGroup = target.closest('[data-node-id]')

      if (nodeGroup) {
        // Start node drag
        const nodeId = nodeGroup.getAttribute('data-node-id')
        const node = nodes.find((n) => n.id === nodeId)
        if (node) {
          isDraggingRef.current = true
          didDragRef.current = false
          dragNodeRef.current = node
          dragStartRef.current = screenToSvg(e.clientX, e.clientY)
          e.preventDefault()
        }
      } else {
        // Start panning on background
        isPanningRef.current = true
        panStartRef.current = { x: e.clientX, y: e.clientY }
        panOffsetRef.current = { x: viewRef.current.panX, y: viewRef.current.panY }
        // Clear click highlight when clicking background
        setClickedHighlightId(null)
        e.preventDefault()
      }
    },
    [nodes, screenToSvg],
  )

  /**
   * Handles mouse move for panning and node dragging.
   */
  const handleMouseMove = useCallback(
    (e: React.MouseEvent<SVGSVGElement>) => {
      if (isPanningRef.current) {
        const dx = e.clientX - panStartRef.current.x
        const dy = e.clientY - panStartRef.current.y
        const nextPanX = panOffsetRef.current.x + dx
        const nextPanY = panOffsetRef.current.y + dy
        applyView({ panX: nextPanX, panY: nextPanY })
      } else if (isDraggingRef.current && dragNodeRef.current) {
        didDragRef.current = true
        const pos = screenToSvg(e.clientX, e.clientY)
        const node = dragNodeRef.current
        // Fix position in simulation
        node.fx = pos.x
        node.fy = pos.y
        node.x = pos.x
        node.y = pos.y

        // Reheat simulation slightly for smooth updates
        if (simulationRef.current) {
          simulationRef.current.alpha(0.1).restart()
        }
      }
    },
    [screenToSvg],
  )

  /**
   * Handles mouse up to stop panning or dragging.
   * When dragging ends, the node stays fixed at its new position.
   * Validates: Requirement 5.3
   */
  const handleMouseUp = useCallback(() => {
    isPanningRef.current = false
    isDraggingRef.current = false
    dragNodeRef.current = null
  }, [])

  /**
   * Handles mouse leave on SVG to stop interactions.
   */
  const handleMouseLeave = useCallback(() => {
    isPanningRef.current = false
    isDraggingRef.current = false
    dragNodeRef.current = null
  }, [])

  /**
   * Starts a pinch with the first two active touch pointers, anchored on the graph point between them.
   * Reads the view from viewRef so a pointer event that lands before React re-rendered sees the latest values.
   */
  const beginPinch = useCallback(() => {
    const svg = svgRef.current
    const entries = [...touchPointersRef.current.entries()].slice(0, 2)
    if (!svg || entries.length < 2) return
    const [[idA, a], [idB, b]] = entries
    const rect = svg.getBoundingClientRect()
    const view = viewRef.current
    isPanningRef.current = false
    isDraggingRef.current = false
    dragNodeRef.current = null
    didDragRef.current = true
    pinchRef.current = {
      ids: [idA, idB],
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      zoom: view.zoom,
      anchor: {
        x: ((a.x + b.x) / 2 - rect.left - view.panX) / view.zoom,
        y: ((a.y + b.y) / 2 - rect.top - view.panY) / view.zoom,
      },
    }
  }, [])

  /**
   * Touch input: one finger pans the background or drags a node (same path as the mouse),
   * two fingers pinch-zoom around their midpoint and pan along with it.
   * Mouse and pen keep using the mouse handlers.
   */
  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== 'touch') return
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (touchPointersRef.current.size === 1) handleMouseDown(e)
      else if (!pinchRef.current) beginPinch()
    },
    [handleMouseDown, beginPinch],
  )

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== 'touch') return
      const pointers = touchPointersRef.current
      if (!pointers.has(e.pointerId)) return
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      const pinch = pinchRef.current
      if (pinch) {
        const svg = svgRef.current
        const a = pointers.get(pinch.ids[0])
        const b = pointers.get(pinch.ids[1])
        if (!svg || !a || !b) return
        const nextZoom = clampZoom(pinch.zoom, (pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.dist - pinch.zoom)
        const rect = svg.getBoundingClientRect()
        const nextPanX = (a.x + b.x) / 2 - rect.left - pinch.anchor.x * nextZoom
        const nextPanY = (a.y + b.y) / 2 - rect.top - pinch.anchor.y * nextZoom
        applyView({ zoom: nextZoom, panX: nextPanX, panY: nextPanY })
      } else if (pointers.size === 1) {
        handleMouseMove(e)
      }
    },
    [handleMouseMove, applyView],
  )

  const handlePointerEnd = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.pointerType !== 'touch') return
      const pointers = touchPointersRef.current
      if (!pointers.delete(e.pointerId)) return
      const pinch = pinchRef.current
      if (pinch && pinch.ids.includes(e.pointerId)) {
        pinchRef.current = null
        if (pointers.size >= 2) {
          // A third finger takes over the lifted one: re-anchor on the new pair.
          beginPinch()
        } else if (pointers.size === 1) {
          // Keep panning with the remaining finger from the latest view.
          const [rest] = [...pointers.values()]
          isPanningRef.current = true
          panStartRef.current = { x: rest.x, y: rest.y }
          panOffsetRef.current = { x: viewRef.current.panX, y: viewRef.current.panY }
        }
      }
      if (pointers.size === 0) {
        pinchRef.current = null
        handleMouseUp()
      }
    },
    [handleMouseUp, beginPinch],
  )

  /**
   * Handles double-click on a node to release it from fixed position.
   * Validates: Requirement 5.3
   */
  const handleNodeDoubleClick = useCallback(
    (e: React.MouseEvent, node: SimNode) => {
      e.preventDefault()
      e.stopPropagation()
      node.fx = null
      node.fy = null
      if (simulationRef.current) {
        simulationRef.current.alpha(0.3).restart()
      }
    },
    [],
  )

  /**
   * Handles click on a graph node.
   * - File nodes: open in tab if exists
   * - Tag/Property nodes: highlight connected file nodes (toggle on second click)
   * Validates: Requirements 4.6, 4.7, 3.4, 4.5
   */
  const handleNodeClick = useCallback(
    (e: NodePointerEvent, node: SimNode) => {
      // Don't open tab if we were dragging
      if (didDragRef.current) return

      e.stopPropagation()

      // Tag/Property nodes: toggle click highlight
      if (node.type === 'tag' || node.type === 'property') {
        setClickedHighlightId((prev) => prev === node.id ? null : node.id)
        return
      }

      // File nodes: open in tab if they exist
      if (!node.exists || !apiClient) return
      const filePath = node.path ?? node.id
      const fileName = filePath.split('/').pop() ?? filePath
      void openTab(tabDispatch, appDispatch, apiClient, vaultId, filePath, fileName)
    },
    [apiClient, tabDispatch, appDispatch, vaultId],
  )

  /**
   * Right-click on a graph node: for a resolved file node, open/reveal/
   * rename/delete plus plugin `file-menu` items. Tag/property nodes and
   * unresolved links aren't backed by a real file, so no menu is shown for
   * those — same as real Obsidian's graph view.
   */
  const handleNodeContextMenu = useCallback(
    (e: NodePointerEvent, node: SimNode) => {
      e.preventDefault()
      e.stopPropagation()
      if (node.type === 'tag' || node.type === 'property' || !node.exists) return

      const filePath = node.path ?? node.id
      const fileName = filePath.split('/').pop() ?? filePath
      const file = buildTFileFromPath(filePath)
      const items: ContextMenuItem[] = [
        {
          id: 'open',
          label: t('commonUi.c_gv_open'),
          icon: <FileText size={14} />,
          run: () => { if (apiClient) void openTab(tabDispatch, appDispatch, apiClient, vaultId, filePath, fileName) },
        },
        { id: 'reveal', label: 'Im Explorer zeigen', icon: <FolderOpen size={14} />, run: () => revealInExplorer(filePath) },
        { id: 'rename', label: 'Umbenennen', icon: <Pencil size={14} />, run: () => renameInExplorer(filePath) },
        { id: 'delete', label: t('commonUi.c_gv_delete'), icon: <Trash2 size={14} />, run: () => deleteInExplorer(filePath) },
        ...buildPluginMenuItems('file-menu', [file, 'graph-context-menu'], 'graph-plugin-menu'),
      ]
      setContextMenu({ x: e.clientX, y: e.clientY, items })
    },
    [apiClient, tabDispatch, appDispatch, vaultId],
  )

  // Obsidian's graph engine for plugins (`internalPlugins.plugins.graph.views.*`): node events go
  // through its prototype methods, so a plugin that wraps them (Hover Editor) acts on this graph.
  // The refs keep the host's reads current without re-registering on every render.
  const engineRef = useRef<GraphEngine | null>(null)
  const hostStateRef = useRef({ nodes, links, centerPath, dimensions, handleNodeClick, handleNodeContextMenu })
  useEffect(() => {
    hostStateRef.current = { nodes, links, centerPath, dimensions, handleNodeClick, handleNodeContextMenu }
  })
  useEffect(() => {
    const findNode = (id: string): SimNode | undefined => hostStateRef.current.nodes.find((n) => n.id === id)
    const { engine, unregister } = registerGraphHost((window as unknown as { app?: unknown }).app, {
      kind: isLocalGraph ? 'localgraph' : 'graph',
      focusFile: () => (isLocalGraph ? hostStateRef.current.centerPath ?? '' : ''),
      nodes: () => hostStateRef.current.nodes.map((n) => ({
        id: n.id, type: nodeKindOf(n), x: n.x ?? 0, y: n.y ?? 0, weight: n.connections, label: n.label,
      })),
      links: () => hostStateRef.current.links.map((l) => ({
        source: typeof l.source === 'string' ? l.source : l.source.id,
        target: typeof l.target === 'string' ? l.target : l.target.id,
      })),
      view: () => ({ scale: viewRef.current.zoom, panX: viewRef.current.panX, panY: viewRef.current.panY, width: hostStateRef.current.dimensions.width, height: hostStateRef.current.dimensions.height }),
      setView: (patch) => applyView({
        ...(patch.scale !== undefined ? { zoom: patch.scale } : {}),
        ...(patch.panX !== undefined ? { panX: patch.panX } : {}),
        ...(patch.panY !== undefined ? { panY: patch.panY } : {}),
      }),
      hover: (_event, id, targetEl) => {
        setHoveredNodeId(id)
        const node = findNode(id)
        if (node?.exists && node.type === 'file' && targetEl) showHoverPreview('graph', node.path, targetEl)
      },
      unhover: () => { setHoveredNodeId(null); hideHoverPreview() },
      click: (event, id) => {
        const node = findNode(id)
        if (node) hostStateRef.current.handleNodeClick(event, node)
      },
      rightClick: (event, id) => {
        const node = findNode(id)
        if (node) hostStateRef.current.handleNodeContextMenu(event, node)
      },
      refresh: () => setNodes((prev) => [...prev]),
      updateSearch: () => setSearchTick((tick) => tick + 1),
    })
    engineRef.current = engine
    return () => {
      unregister()
      if (engineRef.current === engine) engineRef.current = null
    }
  }, [isLocalGraph, applyView])

  /**
   * Handles hover enter on a node.
   * Validates: Requirements 5.4, 5.5
   */
  const handleNodeHoverEnter = useCallback((nodeId: string) => {
    setHoveredNodeId(nodeId)
  }, [])

  /**
   * Handles hover leave on a node.
   * Validates: Requirement 5.6
   */
  const handleNodeHoverLeave = useCallback(() => {
    setHoveredNodeId(null)
  }, [])

  /**
   * Determines if an edge is connected to the hovered or clicked-highlighted node.
   */
  const isEdgeConnectedToFocused = useCallback(
    (link: SimLink, focusId: string | null): boolean => {
      if (!focusId) return false
      const sourceId = typeof link.source === 'string' ? link.source : link.source.id
      const targetId = typeof link.target === 'string' ? link.target : link.target.id
      return sourceId === focusId || targetId === focusId
    },
    [],
  )

  /**
   * Determines if an edge is connected to the hovered node.
   */
  const isEdgeConnectedToHovered = useCallback(
    (link: SimLink): boolean => {
      return isEdgeConnectedToFocused(link, hoveredNodeId)
    },
    [hoveredNodeId, isEdgeConnectedToFocused],
  )

  /**
   * Gets the edge opacity based on hover/click state.
   * Connected edges get full opacity; others get 20%.
   * Validates: Requirements 5.5, 5.6
   */
  const getEdgeOpacity = useCallback(
    (link: SimLink): number => {
      if (timelapseVisible) {
        const sourceId = typeof link.source === 'string' ? link.source : link.source.id
        const targetId = typeof link.target === 'string' ? link.target : link.target.id
        if (!timelapseVisible.has(sourceId) || !timelapseVisible.has(targetId)) return 0
      }
      const focusId = clickedHighlightId ?? hoveredNodeId
      if (!focusId) return 0.6 // default opacity
      return isEdgeConnectedToFocused(link, focusId) ? 1 : 0.2
    },
    [hoveredNodeId, clickedHighlightId, isEdgeConnectedToFocused, timelapseVisible],
  )

  /**
   * Gets the edge stroke color based on hover/click state.
   * Connected edges get accent color; others keep default.
   */
  const getEdgeStroke = useCallback(
    (link: SimLink): string | undefined => {
      const focusId = clickedHighlightId ?? hoveredNodeId
      if (!focusId) return undefined
      return isEdgeConnectedToFocused(link, focusId) ? config.colors.highlight : undefined
    },
    [hoveredNodeId, clickedHighlightId, isEdgeConnectedToFocused, config.colors.highlight],
  )

  /**
   * Handles search input change. Filters nodes and shows dropdown.
   * Validates: Requirements 9.2, 9.4
   */
  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const query = e.target.value
      setSearchQuery(query)

      if (query.trim() === '') {
        setSearchResults([])
        setShowDropdown(false)
        return
      }

      const results = filterNodes(query, graphData?.nodes ?? [])
      setSearchResults(results)
      setShowDropdown(true)
    },
    [graphData],
  )

  /**
   * Handles selection of a node from the search dropdown.
   * Centers the graph on the selected node and highlights it.
   * Validates: Requirement 9.3
   */
  const handleSearchSelect = useCallback(
    (selectedNode: GraphNode) => {
      // Lokaler_Graph: re-center the neighborhood on the selected node instead
      // of just panning to it (Requirement 1.8) — a distinct interaction from
      // the node-click-opens-file behavior (Requirement 1.7), which stays unchanged.
      if (isLocalGraph) {
        setCenterPath(selectedNode.path ?? selectedNode.id)
        applyView({ panX: 0, panY: 0 })
        setShowDropdown(false)
        setSearchQuery('')
        setSearchResults([])
        return
      }

      // Find the simulation node to get its current position
      const simNode = nodes.find((n) => n.id === selectedNode.id)
      if (!simNode || simNode.x == null || simNode.y == null) return

      // Center the graph on the selected node
      const newPanX = dimensions.width / 2 - simNode.x * zoom
      const newPanY = dimensions.height / 2 - simNode.y * zoom
      applyView({ panX: newPanX, panY: newPanY })

      // Highlight the node
      setHighlightedSearchNodeId(selectedNode.id)

      // Close dropdown and clear search
      setShowDropdown(false)
      setSearchQuery('')
      setSearchResults([])
    },
    [isLocalGraph, nodes, dimensions.width, dimensions.height, zoom, applyView],
  )

  /**
   * Handles Escape key to close dropdown.
   */
  const handleSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Escape') {
        setShowDropdown(false)
        setSearchQuery('')
        setSearchResults([])
      }
    },
    [],
  )

  // Close dropdown when clicking outside the search container
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
        setShowDropdown(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  /**
   * Determines if a node is directly connected to the focused (hovered or clicked) node.
   */
  const isNodeConnectedToFocused = useCallback(
    (nodeId: string): boolean => {
      const focusId = clickedHighlightId ?? hoveredNodeId
      if (!focusId) return true
      if (nodeId === focusId) return true
      for (const link of links) {
        const sourceId = typeof link.source === 'string' ? link.source : link.source.id
        const targetId = typeof link.target === 'string' ? link.target : link.target.id
        if (
          (sourceId === focusId && targetId === nodeId) ||
          (targetId === focusId && sourceId === nodeId)
        ) {
          return true
        }
      }
      return false
    },
    [hoveredNodeId, clickedHighlightId, links],
  )

  /**
   * Gets the node opacity based on hover/click state.
   * Connected nodes and the focused node get full opacity; others get 20%.
   * Validates: Requirements 5.5, 5.6
   */
  const getNodeOpacity = useCallback(
    (nodeId: string): number => {
      if (timelapseVisible && !timelapseVisible.has(nodeId)) return 0
      const focusId = clickedHighlightId ?? hoveredNodeId
      if (!focusId) return 1
      return isNodeConnectedToFocused(nodeId) ? 1 : 0.2
    },
    [hoveredNodeId, clickedHighlightId, isNodeConnectedToFocused, timelapseVisible],
  )

  /**
   * Handles config changes from the GraphSettingsPanel.
   * Persists to localStorage and triggers re-fetch when node toggles change.
   */
  const handleConfigChange = useCallback((newConfig: GraphConfig) => {
    setConfig(newConfig)
    saveGraphConfig(newConfig)
  }, [])

  /**
   * Handles reset from the GraphSettingsPanel.
   */
  const handleConfigReset = useCallback(() => {
    resetGraphConfig()
    setConfig(loadGraphConfig())
  }, [])

  /**
   * Updates the Lokaler_Graph Nachbarschaftsradius (clamped to [1, 5]) and
   * persists it alongside the rest of GraphConfig (Requirement 1.13).
   */
  const handleHopsChange = useCallback((newHops: number) => {
    const clamped = Math.min(5, Math.max(1, newHops))
    setConfig((prev) => {
      const next = { ...prev, localGraph: { ...prev.localGraph, hops: clamped } }
      saveGraphConfig(next)
      return next
    })
  }, [])

  /**
   * Fetches graph metadata (for the settings panel) when the panel needs it.
   */
  const fetchMeta = useCallback(async () => {
    if (!apiClient || meta !== null) return
    try {
      const data = await apiClient.getGraphMeta(vaultId)
      setMeta(data)
    } catch (err) {
      warnFailure('graph', err, 'the settings panel lists no tags or properties')
    }
  }, [apiClient, vaultId, meta])

  /**
   * Returns the node fill color based on its type and config.
   */
  const getNodeFill = useCallback(
    (node: SimNode): string => {
      if (node.id === highlightedSearchNodeId) {
        return config.colors.highlight
      }
      switch (node.type) {
        case 'tag': return config.colors.tagNode
        case 'property': return config.colors.propertyNode
        default: return node.exists
          ? groupColors.get(node.path ?? node.id) ?? config.colors.fileNode
          : config.colors.unresolvedNode
      }
    },
    [config.colors, highlightedSearchNodeId, groupColors],
  )

  // Fetch meta once when needed (lazy)
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect
  useEffect(() => { void fetchMeta() }, [apiClient, vaultId])

  // Zentrums-Notiz deleted while its Lokaler_Graph was open (Requirement 1.12) —
  // dedicated, non-retryable state; takes priority over loading/error/empty.
  if (centerDeletedPath !== null) {
    return (
      <div className="graph-view-status" role="alert">
        <p className="graph-view-error">{t('graph.localGraph.centerDeleted', { path: centerDeletedPath })}</p>
      </div>
    )
  }

  // Loading state
  if (loading) {
    return (
      <div className="graph-view-status" role="status" aria-live="polite">
        <span className="app-loading-spinner" aria-hidden="true" />
        <span className="graph-view-loading">{t('common.loading')}</span>
      </div>
    )
  }

  // Error state
  if (error) {
    return (
      <div className="graph-view-status" role="alert">
        <p className="graph-view-error">{error}</p>
        <button className="graph-view-retry" onClick={() => void fetchGraph()}>
          <RefreshCw size={14} />
          <span>{t('graph.retry')}</span>
        </button>
      </div>
    )
  }

  // Empty graph
  if (!displayData || displayData.nodes.length === 0) {
    return (
      <div className="graph-view-status">
        <p className="graph-view-empty">{t('graph.empty')}</p>
      </div>
    )
  }

  return (
    <div className="graph-view-container" ref={containerRef}>
      {/* Settings Panel */}
      <GraphSettingsPanel
        config={config}
        meta={meta}
        onConfigChange={handleConfigChange}
        onReset={handleConfigReset}
      />

      {/* Lokaler_Graph toolbar: Nachbarschaftsradius stepper (Requirement 1.5) */}
      {isLocalGraph && (
        <div className="graph-local-toolbar">
          <span className="graph-local-toolbar-label">{t('graph.localGraph.hopsLabel')}</span>
          <button
            type="button"
            className="graph-local-toolbar-button"
            onClick={() => handleHopsChange(config.localGraph.hops - 1)}
            disabled={config.localGraph.hops <= 1}
            aria-label={t('graph.localGraph.decreaseHops')}
          >
            <Minus size={12} />
          </button>
          <span className="graph-local-toolbar-value">{config.localGraph.hops}</span>
          <button
            type="button"
            className="graph-local-toolbar-button"
            onClick={() => handleHopsChange(config.localGraph.hops + 1)}
            disabled={config.localGraph.hops >= 5}
            aria-label={t('graph.localGraph.increaseHops')}
          >
            <Plus size={12} />
          </button>
        </div>
      )}

      {/* Time-lapse controls */}
      {!isLocalGraph && (
        <div className="graph-timelapse">
          {timelapse ? (
            <>
              <button
                type="button"
                className="graph-local-toolbar-button"
                onClick={() => setTimelapse((prev) => prev && (prev.playing
                  ? { ...prev, playing: false }
                  : { ...prev, cutoff: prev.cutoff >= prev.end ? prev.start : prev.cutoff, playing: true }))}
                aria-label={timelapse.playing ? t('graph.timelapse.pause') : t('graph.timelapse.play')}
              >
                {timelapse.playing ? <Pause size={12} /> : <Play size={12} />}
              </button>
              <input
                type="range"
                className="graph-timelapse-slider"
                min={timelapse.start}
                max={timelapse.end}
                step={Math.max(1, (timelapse.end - timelapse.start) / TIMELAPSE_STEPS)}
                value={timelapse.cutoff}
                onChange={(e) => setTimelapse((prev) => prev && { ...prev, cutoff: Number(e.target.value), playing: false })}
                aria-label={t('graph.timelapse.position')}
              />
              <span className="graph-timelapse-date">{new Date(timelapse.cutoff).toLocaleDateString()}</span>
              <button
                type="button"
                className="graph-local-toolbar-button"
                onClick={() => setTimelapse(null)}
                aria-label={t('graph.timelapse.close')}
              >
                <X size={12} />
              </button>
            </>
          ) : (
            <button type="button" className="graph-timelapse-start" onClick={() => void startTimelapse()}>
              <Play size={12} />
              <span>{t('graph.timelapse.start')}</span>
            </button>
          )}
          {timelapseError && <span role="alert" className="graph-timelapse-error">{t('graph.timelapse.error')}</span>}
        </div>
      )}

      {/* Search UI — positioned absolutely over the SVG */}
      <div className="graph-search-container" ref={searchContainerRef}>
        <div className="graph-search-input-wrapper">
          <Search size={14} className="graph-search-icon" />
          <input
            type="text"
            className="graph-search-input"
            placeholder={t('commonUi.c_gv_search')}
            value={searchQuery}
            onChange={handleSearchChange}
            onKeyDown={handleSearchKeyDown}
          />
        </div>
        {showDropdown && (
          <div className="graph-search-dropdown">
            {searchResults.length > 0 ? (
              searchResults.map((result) => (
                <button
                  key={result.id}
                  className="graph-search-item"
                  onClick={() => handleSearchSelect(result)}
                  type="button"
                >
                  {result.label}
                </button>
              ))
            ) : (
              <div className="graph-search-no-results">{t('commonUi.c_gv_noResults')}</div>
            )}
          </div>
        )}
      </div>

      <svg
        ref={svgRef}
        className="graph-view-svg"
        viewBox={`0 0 ${dimensions.width} ${dimensions.height}`}
        role="img"
        aria-label={t('graph.ariaLabel', { nodeCount: nodes.length, edgeCount: links.length })}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseLeave}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        style={{ cursor: isPanningRef.current ? 'grabbing' : 'grab', width: '100%', height: '100%', touchAction: 'none' }} // eslint-disable-line react-hooks/refs
      >
        {/* Transform group for zoom and pan */}
        <g transform={`translate(${panX}, ${panY}) scale(${zoom})`}>
          {/* Edges */}
          <g className="graph-view__edges">
            {links.map((link, i) => {
              const source = link.source as SimNode
              const target = link.target as SimNode
              if (source.x == null || source.y == null || target.x == null || target.y == null) return null
              const opacity = getEdgeOpacity(link)
              const stroke = getEdgeStroke(link)
              return (
                <line
                  key={`edge-${i}`}
                  className="graph-edge"
                  x1={source.x}
                  y1={source.y}
                  x2={target.x}
                  y2={target.y}
                  style={{
                    stroke: stroke ?? config.colors.edge,
                    strokeOpacity: opacity,
                    ...(hoveredNodeId && isEdgeConnectedToHovered(link) ? { strokeWidth: 2 } : {}),
                  }}
                />
              )
            })}
          </g>

          {/* Nodes */}
          <g className="graph-view__nodes">
            {nodes.map((node) => {
              if (node.x == null || node.y == null) return null
              const nodeOpacity = getNodeOpacity(node.id)
              const isSearchHighlighted = highlightedSearchNodeId === node.id
              const isCenterNode = isLocalGraph && (node.path ?? node.id) === centerPath
              const displayRadius = isSearchHighlighted || isCenterNode ? node.radius * 1.5 : node.radius
              return (
                <g
                  key={node.id}
                  data-node-id={node.id}
                  className={`${node.exists ? 'graph-node' : 'graph-node-unresolved'}${isSearchHighlighted ? ' graph-node-search-highlight' : ''}${isCenterNode ? ' graph-node-center' : ''}`}
                  onClick={(e) => { const engine = engineRef.current; if (!engine) { handleNodeClick(e, node); return } if (!didDragRef.current) e.stopPropagation(); engine.onNodeClick(e.nativeEvent, node.id, nodeKindOf(node)) }}
                  onDoubleClick={(e) => handleNodeDoubleClick(e, node)}
                  onContextMenu={(e) => { const engine = engineRef.current; if (!engine) { handleNodeContextMenu(e, node); return } e.preventDefault(); e.stopPropagation(); engine.onNodeRightClick(e.nativeEvent, node.id, nodeKindOf(node)) }}
                  {...longPress}
                  onMouseEnter={(e) => { const engine = engineRef.current; if (engine) engine.onNodeHover(e.nativeEvent, node.id, nodeKindOf(node)); else { handleNodeHoverEnter(node.id); if (node.exists && node.type === 'file') showHoverPreview('graph', node.path, e.currentTarget) } }}
                  onMouseLeave={() => { const engine = engineRef.current; if (engine) engine.onNodeUnhover(); else { handleNodeHoverLeave(); hideHoverPreview() } }}
                  style={{ cursor: node.exists ? 'pointer' : 'default', opacity: nodeOpacity, ...(nodeOpacity === 0 ? { pointerEvents: 'none' as const } : {}) }}
                >
                  <circle
                    cx={node.x}
                    cy={node.y}
                    r={displayRadius}
                    fill={getNodeFill(node)}
                    style={isSearchHighlighted || isCenterNode ? {
                      stroke: 'var(--graph-search-highlight)',
                      strokeWidth: 3,
                    } : undefined}
                  >
                    <title>{node.label}</title>
                  </circle>
                </g>
              )
            })}
          </g>
        </g>

        {/* Labels rendered OUTSIDE the zoom transform group for crisp text */}
        <g className="graph-view__labels">
          {nodes.map((node) => {
            if (node.x == null || node.y == null) return null
            const label = truncateLabel(node.label)
            const nodeOpacity = getNodeOpacity(node.id)
            const isSearchHighlighted = highlightedSearchNodeId === node.id
            const isCenterNode = isLocalGraph && (node.path ?? node.id) === centerPath
            const displayRadius = isSearchHighlighted || isCenterNode ? node.radius * 1.5 : node.radius
            // Calculate screen position: apply zoom and pan manually
            const screenX = node.x * zoom + panX
            const screenY = (node.y + displayRadius + 12) * zoom + panY
            // Scale font size with zoom so labels don't dominate when zoomed out
            const fontSize = 11 * zoom
            // Hide labels when they'd be too small to read
            if (fontSize < 3) return null
            return (
              <text
                key={`label-${node.id}`}
                x={screenX}
                y={screenY}
                className="graph-label"
                textAnchor="middle"
                style={{ opacity: nodeOpacity, fontSize: `${fontSize}px` }}
              >
                {label}
              </text>
            )
          })}
        </g>
      </svg>
      {contextMenu && (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.items}
          onClose={() => setContextMenu(null)}
          onSelect={() => setContextMenu(null)}
        />
      )}
    </div>
  )
}
