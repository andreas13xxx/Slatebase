/**
 * Obsidian's graph engine for plugins, backed by Slatebase's own graph (`components/GraphView.tsx`).
 *
 * Obsidian draws its graph with a PIXI renderer and routes pointer events through a
 * `GraphEngine` (`view.engine` on the local graph, `view.dataEngine` on the global one).
 * Plugins reach it through `app.internalPlugins.plugins.graph.views.graph(leaf)` /
 * `.localgraph(leaf)` and either patch `engine.constructor.prototype` (Hover Editor wraps
 * `onNodeHover` to preview unresolved links) or read the renderer's node list.
 *
 * Slatebase's graph is an SVG view, so the engine here is a thin adapter: every mounted
 * `GraphView` registers a {@link GraphHost} and gets an engine. Its hover/click/right-click
 * events go through the engine's prototype methods, so a plugin patch takes effect on the
 * real graph. What the SVG renderer has no counterpart for (PIXI graphics, the layout
 * worker, screenshots) is absent; reading it is caught by the plugin's own guard
 * (`renderer?.worker`) or is a plain `undefined`, as in Obsidian before the view is shown.
 *
 * Shape: obsidian-typings `GraphEngine`, `GraphRenderer`, `GraphNode`, `GraphView`,
 * `LocalGraphView` (community typings, not the official API).
 *
 * @module graph-engine
 */
import { GRAPH_CONFIG_KEYS, isGraphConfigKey, graphConfigValueProblem, type GraphConfigValues } from '@slatebase/shared-contracts'
import { warnOnce } from './log'
import { getGraphValue, updateGraph, onGraphChange } from '../../state/vaultGraphStore'
import { loadGraphConfig, saveGraphConfig } from '../../components/graph-config'
import { extractErrorMessage } from '../../utils/error'

/** Obsidian's node type strings: `''` = an existing note. */
export type GraphNodeKind = '' | 'unresolved' | 'tag' | 'attachment' | 'property'

/** One node as the host reports it. */
export interface GraphHostNode {
  id: string
  type: GraphNodeKind
  x: number
  y: number
  /** Number of connections (Obsidian: `weight`). */
  weight: number
  /** Display label. */
  label: string
}

/** One link as the host reports it (node ids). */
export interface GraphHostLink {
  source: string
  target: string
}

/** What a mounted `GraphView` gives the engine. */
export interface GraphHost {
  kind: 'graph' | 'localgraph'
  /** File the local graph is centered on, `''` for the global graph. */
  focusFile(): string
  nodes(): GraphHostNode[]
  links(): GraphHostLink[]
  view(): { scale: number; panX: number; panY: number; width: number; height: number }
  setView(patch: Partial<{ scale: number; panX: number; panY: number }>): void
  /** Slatebase's default reactions to node events. */
  hover(event: MouseEvent, id: string, targetEl: Element | null): void
  unhover(): void
  click(event: MouseEvent, id: string): void
  rightClick(event: MouseEvent, id: string): void
  /** Forces a re-render (Obsidian: `renderer.changed()`). */
  refresh(): void
  /** Re-runs the graph.json `search` filter and colour-group queries. */
  updateSearch(): void
}

/** Obsidian's graph options: graph.json's keys, plus the local graph's own ones. */
export type GraphOptions = Partial<GraphConfigValues> & {
  localJumps?: number
  localBacklinks?: boolean
  localForelinks?: boolean
  localInterlinks?: boolean
}

/** Smallest and largest neighbourhood radius Slatebase's local graph offers. */
const MIN_LOCAL_JUMPS = 1
const MAX_LOCAL_JUMPS = 5

/**
 * The options as Obsidian's `engine.getOptions()` returns them: every graph.json key with its
 * current value. The local graph adds `localJumps` (Slatebase's hops) and the link directions;
 * Slatebase's neighbourhood always follows links both ways and keeps the links between
 * neighbours, so the three direction switches read `true`.
 */
export function readGraphOptions(kind: 'graph' | 'localgraph'): GraphOptions {
  const options: Record<string, unknown> = {}
  for (const key of Object.keys(GRAPH_CONFIG_KEYS) as Array<keyof GraphConfigValues>) options[key] = getGraphValue(key)
  if (kind === 'localgraph') {
    options['localJumps'] = loadGraphConfig().localGraph.hops
    options['localBacklinks'] = true
    options['localForelinks'] = true
    options['localInterlinks'] = true
  }
  return options as GraphOptions
}

/**
 * `engine.setOptions()`: graph.json keys go to the vault's graph.json (the same file Obsidian
 * writes), `localJumps` to the local graph's radius. Values the file table rejects, switching off
 * a link direction and unknown keys are refused with a warning, never dropped silently.
 */
export async function writeGraphOptions(options: Record<string, unknown> | undefined): Promise<void> {
  if (!options) return
  const patch: Record<string, unknown> = {}
  const refused: string[] = []
  for (const [key, value] of Object.entries(options)) {
    if (isGraphConfigKey(key)) {
      if (getGraphValue(key) === value) continue
      const problem = graphConfigValueProblem(key, value)
      if (problem) refused.push(`${key} (${problem})`)
      else patch[key] = value
    } else if (key === 'localJumps') {
      if (typeof value !== 'number' || !Number.isInteger(value)) { refused.push('localJumps (not an integer)'); continue }
      const hops = Math.min(MAX_LOCAL_JUMPS, Math.max(MIN_LOCAL_JUMPS, value))
      if (hops !== value) refused.push(`localJumps (${value} clamped to ${hops})`)
      const config = loadGraphConfig()
      if (config.localGraph.hops !== hops) saveGraphConfig({ ...config, localGraph: { ...config.localGraph, hops } })
    } else if (key === 'localBacklinks' || key === 'localForelinks' || key === 'localInterlinks') {
      if (value !== true) refused.push(`${key} (Slatebase's local graph always follows links both ways)`)
    } else {
      refused.push(`${key} (unknown option)`)
    }
  }
  if (refused.length > 0) warnOnce(`graph-engine::setOptions::${refused.join(',')}`, `[GraphEngine] setOptions() ignored: ${refused.join('; ')}.`)
  if (Object.keys(patch).length === 0) return
  try {
    await updateGraph(patch as Partial<GraphConfigValues>)
  } catch (err) {
    console.warn(`[GraphEngine] setOptions() could not write graph.json: ${extractErrorMessage(err, 'unknown error')}`)
  }
}

/** A node object in Obsidian's shape, built from the host's data. */
export interface GraphNodeView {
  id: string
  type: GraphNodeKind
  x: number
  y: number
  weight: number
  forward: Record<string, GraphLinkView>
  reverse: Record<string, GraphLinkView>
  renderer: GraphRendererAdapter
  getDisplayText(): string
  getRelated(): string[]
  getSize(): number
  onClick(e: MouseEvent): void
}

/** A link object in Obsidian's shape. */
export interface GraphLinkView {
  source: GraphNodeView
  target: GraphNodeView
  renderer: GraphRendererAdapter
}

function hostMissing(method: string): void {
  warnOnce(`graph-engine::detached::${method}`, `[GraphEngine] ${method}() on a graph engine whose graph view is not open in Slatebase; nothing happens. Open the graph view first.`)
}

let pluginOptions: Record<string, unknown> | null = null

/**
 * `internalPlugins.plugins.graph.instance.options`: one object for every app, which plugins change
 * and then pass to `saveOptions()`. It is refreshed from graph.json whenever the file changes.
 */
export function getGraphPluginOptions(): Record<string, unknown> {
  if (!pluginOptions) {
    const options: Record<string, unknown> = { ...readGraphOptions('graph') }
    onGraphChange(() => { Object.assign(options, readGraphOptions('graph')) })
    pluginOptions = options
  }
  return pluginOptions
}

/**
 * Obsidian's graph renderer, read live from the host. Positions, zoom and pan are the
 * SVG graph's; `setPan`/`setScale`/`zoomTo` move it.
 */
export class GraphRendererAdapter {
  /** The engine that owns this renderer (Obsidian routes node events through it). */
  readonly engine: GraphEngine
  /** The node under the pointer, as Obsidian tracks it. */
  highlightNode: GraphNodeView | null = null
  /** Node being dragged; Slatebase's drag is internal to the SVG view. */
  dragNode: GraphNodeView | null = null

  constructor(engine: GraphEngine) {
    this.engine = engine
  }

  private get host(): GraphHost | null { return this.engine.host }

  /** Nodes in Obsidian's shape (rebuilt on every read, so they match what is on screen). */
  get nodes(): GraphNodeView[] {
    return this.build().nodes
  }

  get links(): GraphLinkView[] {
    return this.build().links
  }

  get nodeLookup(): Record<string, GraphNodeView> {
    const lookup: Record<string, GraphNodeView> = {}
    for (const node of this.build().nodes) lookup[node.id] = node
    return lookup
  }

  get scale(): number { return this.host?.view().scale ?? 1 }
  get targetScale(): number { return this.scale }
  get panX(): number { return this.host?.view().panX ?? 0 }
  get panY(): number { return this.host?.view().panY ?? 0 }
  get width(): number { return this.host?.view().width ?? 0 }
  get height(): number { return this.host?.view().height ?? 0 }
  /** Obsidian's renderer lives in its own iframe/canvas; here the SVG's parent is the container. */
  get containerEl(): HTMLElement | null {
    return document.querySelector<HTMLElement>('.graph-view')
  }

  setScale(scale: number): void {
    if (!this.host) return hostMissing('setScale')
    this.host.setView({ scale })
  }

  setPan(panX: number, panY: number): void {
    if (!this.host) return hostMissing('setPan')
    this.host.setView({ panX, panY })
  }

  resetPan(): void {
    this.setPan(0, 0)
  }

  /** Zooms to `scale`, keeping `pointer` (screen coordinates inside the graph) fixed. */
  zoomTo(scale: number, pointer?: { x: number; y: number }): void {
    const host = this.host
    if (!host) return hostMissing('zoomTo')
    const { scale: old, panX, panY } = host.view()
    if (!pointer || old === 0) return host.setView({ scale })
    const ratio = scale / old
    host.setView({ scale, panX: pointer.x - (pointer.x - panX) * ratio, panY: pointer.y - (pointer.y - panY) * ratio })
  }

  /** Obsidian: mark the scene dirty. Slatebase re-renders the SVG. */
  changed(): void {
    this.host?.refresh()
  }

  queueRender(): void {
    this.changed()
  }

  getHighlightNode(): GraphNodeView | null {
    return this.highlightNode
  }

  // Obsidian's renderer forwards node events to the engine; plugins call either.
  onNodeHover(event: MouseEvent, id: string, type: string): void { this.engine.onNodeHover(event, id, type) }
  onNodeUnhover(): void { this.engine.onNodeUnhover() }
  onNodeClick(event: MouseEvent, id: string, type: string): void { this.engine.onNodeClick(event, id, type) }
  onNodeRightClick(event: MouseEvent, id: string, type: string): void { this.engine.onNodeRightClick(event, id, type) }

  private build(): { nodes: GraphNodeView[]; links: GraphLinkView[] } {
    const host = this.host
    if (!host) return { nodes: [], links: [] }
    const byId = new Map<string, GraphNodeView>()
    const renderer: GraphRendererAdapter = this.engine.renderer
    for (const n of host.nodes()) {
      const node: GraphNodeView = {
        id: n.id, type: n.type, x: n.x, y: n.y, weight: n.weight, forward: {}, reverse: {}, renderer,
        getDisplayText: () => n.label,
        getRelated: () => [...Object.keys(node.forward), ...Object.keys(node.reverse)],
        getSize: () => 1 + Math.sqrt(n.weight),
        onClick: (e: MouseEvent) => renderer.onNodeClick(e, n.id, n.type),
      }
      byId.set(n.id, node)
    }
    const links: GraphLinkView[] = []
    for (const l of host.links()) {
      const source = byId.get(l.source)
      const target = byId.get(l.target)
      if (!source || !target) continue
      const link: GraphLinkView = { source, target, renderer }
      source.forward[target.id] = link
      target.reverse[source.id] = link
      links.push(link)
    }
    return { nodes: [...byId.values()], links }
  }
}

/**
 * Obsidian's `GraphEngine`. One per open graph view; all share this prototype, so a plugin
 * that wraps `onNodeHover` & co. on `engine.constructor.prototype` changes every graph.
 */
export class GraphEngine {
  readonly app: unknown
  /** The registered host, `null` for an engine handed out while no graph view is open. */
  host: GraphHost | null
  readonly renderer: GraphRendererAdapter
  /** The view object plugins got from `views.graph()`/`views.localgraph()`. */
  view: unknown = null
  /** Hover popover state; plugins that open their own popover keep it here (Obsidian does too). */
  hoverPopover: unknown = null
  /** Last link text hovered (Hover Editor reads and writes it). */
  lastHoverLink: string | null = null

  constructor(app: unknown, host: GraphHost | null) {
    this.app = app
    this.host = host
    this.renderer = new GraphRendererAdapter(this)
  }

  /** File the local graph is centered on (`''` for the global graph). */
  get currentFocusFile(): string {
    return this.host?.focusFile() ?? ''
  }

  /**
   * Pointer entered a node. Slatebase's default: preview an existing note. Plugins wrap this
   * (Hover Editor handles `type === 'unresolved'` itself and calls the original otherwise).
   */
  onNodeHover(event: MouseEvent, id: string, _type: string): void {
    if (!this.host) return hostMissing('onNodeHover')
    this.renderer.highlightNode = this.renderer.nodeLookup[id] ?? null
    const target = event?.target instanceof Element ? event.target.closest('[data-node-id]') : null
    this.host.hover(event, id, target)
  }

  /** Pointer left the node. */
  onNodeUnhover(): void {
    this.renderer.highlightNode = null
    if (!this.host) return
    this.host.unhover()
  }

  /** Node clicked: opens the note (tags/properties highlight their notes). */
  onNodeClick(event: MouseEvent, id: string, _type: string): void {
    if (!this.host) return hostMissing('onNodeClick')
    this.host.click(event, id)
  }

  /** Node right-clicked: the file menu incl. plugin `file-menu` items. */
  onNodeRightClick(event: MouseEvent, id: string, _type: string): void {
    if (!this.host) return hostMissing('onNodeRightClick')
    this.host.rightClick(event, id)
  }

  /** Obsidian: redraw. Slatebase re-renders the SVG graph. */
  render(): void {
    this.host?.refresh()
  }

  private get kind(): 'graph' | 'localgraph' {
    return this.host?.kind ?? ((this.view as { getViewType?: () => string } | null)?.getViewType?.() === 'localgraph' ? 'localgraph' : 'graph')
  }

  /** Current options (graph.json keys; plus `localJumps` & co. on the local graph). */
  getOptions(): GraphOptions {
    return readGraphOptions(this.kind)
  }

  /** Writes options to graph.json / the local graph radius; the open graph follows the file. */
  setOptions(options: Record<string, unknown> | undefined): void {
    void writeGraphOptions(options)
  }

  /** Obsidian: re-run the search filter and colour groups after the vault or the query changed. */
  updateSearch(): void {
    this.host?.updateSearch()
  }

  /** Obsidian's `options` field is the same live view as `getOptions()`. */
  get options(): GraphOptions {
    return this.getOptions()
  }
}

/**
 * View object handed out by `views.graph(leaf)` / `views.localgraph(leaf)`. In Obsidian this is
 * a real `GraphView`/`LocalGraphView` for the leaf; here it fronts the engine of the open graph
 * of that kind, or a detached engine when none is open (patching its prototype still works).
 */
export function createGraphViewHandle(kind: 'graph' | 'localgraph', app: unknown, leaf: unknown): Record<string, unknown> {
  const engine = mountedEngines.get(kind) ?? new GraphEngine(app, null)
  const view: Record<string, unknown> = {
    leaf,
    engine,
    // The global graph names it `dataEngine` in Obsidian.
    dataEngine: engine,
    renderer: engine.renderer,
    getViewType: () => kind,
    update: () => engine.render(),
    onOptionsChange: () => engine.render(),
  }
  if (!engine.host) engine.view = view
  return view
}

const mountedEngines = new Map<'graph' | 'localgraph', GraphEngine>()

/**
 * Called by a mounted `GraphView`: returns the engine its node events must go through.
 * `unregister` on unmount. The newest mounted view of a kind answers `views.<kind>()`.
 */
export function registerGraphHost(app: unknown, host: GraphHost): { engine: GraphEngine; unregister: () => void } {
  const engine = new GraphEngine(app, host)
  mountedEngines.set(host.kind, engine)
  return {
    engine,
    unregister: () => {
      if (mountedEngines.get(host.kind) === engine) mountedEngines.delete(host.kind)
      engine.host = null
    },
  }
}

/** Test hook. */
export function __resetGraphEnginesForTests(): void {
  mountedEngines.clear()
}
