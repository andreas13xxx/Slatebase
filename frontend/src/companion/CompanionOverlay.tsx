/**
 * The companion's layer: a fixed, click-through overlay over the whole window
 * with the creature and its speech bubble.
 *
 * Mounted once in `App.tsx` (keyed by vault, so every vault gets its own
 * creature state). It owns the page listeners and the animation loop and hands
 * everything else to `CompanionController`. Only the creature (while resting)
 * and the bubble take mouse input; everything else passes straight through.
 *
 * @module companion/CompanionOverlay
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { IApiClient } from '../api'
import { useCompanionSettings } from '../hooks/useCompanionSettings'
import { useTranslation } from '../i18n'
import { useLongPress } from '../hooks/useLongPress'
import { ContextMenu, type ContextMenuItem } from '../components/ContextMenu'
import { countWords } from '../hooks/useWordStats'
import { getActiveEditorView } from '../editor/plugin-extensions'
import { onRealtimeVaultChange } from '../state/realtimeVaultBridge'
import { useAppContext } from '../state'
import { useTabContext } from '../state/tabContext'
import type { DirectoryTree } from '../types'
import { CompanionBubble } from './CompanionBubble'
import { CompanionThought } from './CompanionThought'
import { buildCompanionMenu } from './companionMenu'
import { useBubbleText } from './useBubbleText'
import { CompanionSprite } from './CompanionSprite'
import { BasketBack, BasketFront, YarnBall } from './CompanionProps'
import { companionSay, onCompanionNotification, onCompanionSay } from './companionBridge'
import { CompanionExtraCreature } from './CompanionExtraCreature'
import { useCustomCreatureSrc } from './useCustomCreatureSrc'
import { CompanionController } from './companionController'
import { createDomEnv } from './zones'
import type { BubbleAction, CompanionBubble as BubbleData } from './types'
import './companion.css'

/** Props of {@link CompanionOverlay}. */
export interface CompanionOverlayProps {
  vaultId: string
  apiClient: IApiClient
  /** Opens (or creates) today's daily note. */
  onOpenDailyNote: () => void
  /** Opens a note; with a heading text it also scrolls to that heading. */
  onOpenNote: (path: string, heading?: string) => void
}

/** Frames are skipped below this interval (about 30 fps). */
const MIN_FRAME_MS = 33
/** A frame that took longer than this is treated as a pause, not as time passed. */
const MAX_FRAME_MS = 100
/** How often the active document's word count is read. */
const WORD_POLL_MS = 1000

function countFiles(tree: DirectoryTree | null | undefined): number {
  if (!tree) return 0
  if (tree.type === 'file') return 1
  return (tree.children ?? []).reduce((sum, child) => sum + countFiles(child), 0)
}

function collectPaths(tree: DirectoryTree | null | undefined): string[] {
  if (!tree) return []
  if (tree.type === 'file') return [tree.path]
  return (tree.children ?? []).flatMap((child) => collectPaths(child))
}

function LiveAnnouncement({ bubble, name }: { bubble: BubbleData; name: string }) {
  const text = useBubbleText(bubble, name)
  return <div className="companion-live" role="status" aria-live="polite">{`${name}: ${text}`}</div>
}

/** The creature layer. Renders nothing when the companion is off for this vault. */
export function CompanionOverlay({ vaultId, apiClient, onOpenDailyNote, onOpenNote }: CompanionOverlayProps) {
  const { settings, update } = useCompanionSettings()
  const { t } = useTranslation()
  const { state } = useAppContext()
  const { tabState } = useTabContext()
  const activeTabId = tabState.activeTabId

  const [controller] = useState(() => new CompanionController(createDomEnv({ apiClient, vaultId }), settings))
  const snapshot = useSyncExternalStore(controller.subscribe.bind(controller), controller.getSnapshot)
  const customSrc = useCustomCreatureSrc(settings.creature, apiClient, vaultId)

  const creatureRef = useRef<HTMLDivElement>(null)
  const basketBackRef = useRef<HTMLDivElement>(null)
  const basketFrontRef = useRef<HTMLDivElement>(null)
  const toyRef = useRef<HTMLDivElement>(null)
  const dragOffset = useRef<{ moved: boolean } | null>(null)
  const lastStrokePoint = useRef<{ x: number; y: number } | null>(null)
  const longPress = useLongPress()
  const menuOpenedByPress = useRef(false)
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  const openDailyRef = useRef(onOpenDailyNote)
  const openNoteRef = useRef(onOpenNote)
  const activeTabRef = useRef(activeTabId)

  useEffect(() => { openDailyRef.current = onOpenDailyNote }, [onOpenDailyNote])
  useEffect(() => { openNoteRef.current = onOpenNote }, [onOpenNote])

  /** Opens the context menu at a screen position, built from the controller's current state. */
  const openMenu = useCallback((x: number, y: number) => {
    setMenu({
      x,
      y,
      items: buildCompanionMenu(
        { careEnabled: settings.care.enabled, feedCooldownMs: controller.getFeedCooldownMs(), focus: controller.getFocusInfo() },
        t,
      ),
    })
  }, [controller, settings.care.enabled, t])
  const openMenuRef = useRef<() => void>(() => undefined)
  useEffect(() => {
    // The palette command opens the menu at the creature, so the keyboard reaches it too.
    openMenuRef.current = () => {
      const rect = creatureRef.current?.getBoundingClientRect()
      if (rect !== undefined && !controller.getSnapshot().hidden) openMenu(rect.left, rect.top)
    }
  }, [controller, openMenu])

  // What the controller may look at: the vault's files and the open note (read on demand).
  const tree = state.vaultTrees[vaultId]
  useEffect(() => {
    controller.setSources({
      listFiles: () => collectPaths(tree),
      activePath: () => {
        const prefix = `${vaultId}::`
        return typeof activeTabId === 'string' && activeTabId.startsWith(prefix) ? activeTabId.slice(prefix.length) : null
      },
    })
  }, [controller, tree, vaultId, activeTabId])
  useEffect(() => { activeTabRef.current = activeTabId }, [activeTabId])

  // Apply settings (and the reduced-motion preference) to the controller.
  useEffect(() => {
    // matchMedia is missing in some environments (jsdom); without it motion stays on.
    const query = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    const apply = () => { controller.configure(settings, query?.matches ?? false) }
    apply()
    query?.addEventListener('change', apply)
    return () => { query?.removeEventListener('change', apply) }
  }, [controller, settings])

  // Animation loop: one requestAnimationFrame chain, paused while the tab is hidden.
  useEffect(() => {
    let frame = 0
    let last = performance.now()
    const loop = (ts: number) => {
      frame = requestAnimationFrame(loop)
      const dt = ts - last
      if (dt < MIN_FRAME_MS) return
      last = ts
      controller.tick(Math.min(dt, MAX_FRAME_MS))
      const el = creatureRef.current
      if (el !== null) {
        const p = controller.getPosition()
        el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
        // Behind the toolbar or a panel: the part of the creature inside it is cut off.
        el.style.clipPath = controller.getClip() ?? ''
      }
      const basket = controller.getBasket()
      for (const node of [basketBackRef.current, basketFrontRef.current]) {
        if (node === null || basket === null) continue
        node.style.transform = `translate3d(${basket.x.toFixed(1)}px, ${basket.y.toFixed(1)}px, 0)`
        node.style.width = `${basket.w}px`
        node.style.height = `${basket.h}px`
      }
      const toyEl = toyRef.current
      const toy = controller.getToy()
      if (toyEl !== null) {
        toyEl.style.display = toy === null ? 'none' : 'block'
        if (toy !== null) {
          toyEl.style.width = `${toy.d}px`
          toyEl.style.height = `${toy.d}px`
          toyEl.style.transform = `translate3d(${toy.x.toFixed(1)}px, ${toy.y.toFixed(1)}px, 0) rotate(${toy.rot.toFixed(0)}deg)`
        }
      }
    }
    const onVisibility = () => {
      controller.setPageVisible(!document.hidden)
      if (document.hidden) {
        cancelAnimationFrame(frame)
      } else {
        last = performance.now()
        frame = requestAnimationFrame(loop)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (!document.hidden) frame = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [controller])

  // Page input: passive, never prevents anything.
  useEffect(() => {
    const onKey = () => { controller.notifyKey() }
    const onPointerMove = (e: PointerEvent) => { controller.notifyPointer({ x: e.clientX, y: e.clientY }) }
    const onInput = () => { controller.notifyInput() }
    window.addEventListener('keydown', onKey, { capture: true, passive: true })
    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onInput, { capture: true, passive: true })
    window.addEventListener('wheel', onInput, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onInput, { capture: true })
      window.removeEventListener('wheel', onInput)
    }
  }, [controller])

  // Events from the rest of the app: own saves via the bridge, other people's via SSE.
  useEffect(() => {
    const offBridge = onCompanionNotification((n) => {
      if (n === 'menu') openMenuRef.current()
      else controller.notify(n)
    })
    const offSay = onCompanionSay((text) => { controller.say(text) })
    // Small plugin API: `window.slatebaseCompanion.say('…')`.
    const api = Object.freeze({ say: companionSay })
    Object.defineProperty(window, 'slatebaseCompanion', { value: api, configurable: true, writable: false })
    const offRealtime = onRealtimeVaultChange((event) => {
      if (event.vaultId === vaultId && event.action === 'saved') controller.notify('noteSaved')
    })
    return () => {
      offBridge()
      offSay()
      offRealtime()
      Reflect.deleteProperty(window, 'slatebaseCompanion')
    }
  }, [controller, vaultId])

  // A new file in the tree means a new note (the first load only sets the baseline).
  const fileCount = countFiles(state.vaultTrees[vaultId])
  const lastFileCount = useRef<number | null>(null)
  useEffect(() => {
    const previous = lastFileCount.current
    lastFileCount.current = fileCount
    if (previous !== null && fileCount > previous && fileCount - previous <= 3) controller.notify('noteCreated')
  }, [controller, fileCount])

  // Words written today: read the active document once a second, only while the goal is on.
  const wordGoalOn = settings.enabled
  useEffect(() => {
    if (!wordGoalOn) return
    const id = window.setInterval(() => {
      const view = getActiveEditorView()
      controller.observeWords(
        view === null ? null : activeTabRef.current,
        view === null ? 0 : countWords(view.state.doc.toString()),
      )
    }, WORD_POLL_MS)
    return () => { window.clearInterval(id) }
  }, [controller, wordGoalOn])

  if (!settings.enabled) return null

  const answer = (action: BubbleAction) => {
    const bubble = snapshot.bubble
    controller.answerBubble(action)
    if (action !== 'open' || bubble === null) return
    if (bubble.kind === 'daily') openDailyRef.current()
    else if ((bubble.kind === 'tasks' || bubble.kind === 'noteOfDay') && bubble.path !== undefined) {
      openNoteRef.current(bubble.path, bubble.kind === 'tasks' ? bubble.text : undefined)
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    menuOpenedByPress.current = false
    longPress.onPointerDown(e)
    if (!snapshot.interactive || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragOffset.current = { moved: false }
    controller.beginDrag()
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    longPress.onPointerMove(e)
    const drag = dragOffset.current
    if (drag === null) {
      // Moving over the resting creature without a drag strokes it (not over the speech bubble).
      const last = lastStrokePoint.current
      lastStrokePoint.current = { x: e.clientX, y: e.clientY }
      if (snapshot.interactive && last !== null && !(e.target instanceof Element && e.target.closest('.companion-bubble'))) {
        controller.strokeMove(Math.hypot(e.clientX - last.x, e.clientY - last.y))
      }
      return
    }
    drag.moved = true
    controller.dragTo({ x: e.clientX, y: e.clientY })
  }
  const onPointerLeave = () => {
    longPress.onPointerLeave()
    lastStrokePoint.current = null
    controller.endStroke()
  }
  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!snapshot.interactive) return
    // Claims the event so the app-wide fallback does not swallow it, and the native menu stays away.
    e.preventDefault()
    menuOpenedByPress.current = true
    openMenu(e.clientX, e.clientY)
  }
  const onMenuSelect = (id: string) => {
    if (id === 'feed') controller.feed()
    else if (id === 'pet') controller.pet()
    else if (id === 'focus') controller.toggleFocus()
    else if (id === 'off') update({ enabled: false })
  }
  const onPointerUp = () => {
    longPress.onPointerUp()
    const drag = dragOffset.current
    if (drag === null) return
    dragOffset.current = null
    controller.endDrag()
    // A press that opened the menu (touch long-press) is not a click on the creature.
    if (!drag.moved && !menuOpenedByPress.current) controller.click()
  }

  const position = controller.getPosition()
  const vertical = position.y < 160 ? 'below' : 'above'
  const horizontal = position.x > window.innerWidth / 2 ? 'end' : 'start'

  return (
    <div className="companion-layer">
      {/* The basket is drawn in two parts so the creature can lie "in" it: back rim, creature, front rim. */}
      <div ref={basketBackRef} className="companion-basket companion-basket--back"
        data-visible={snapshot.basketVisible}
        aria-hidden="true">
        <BasketBack />
      </div>
      <div ref={toyRef} className="companion-toy" aria-hidden="true">
        <YarnBall />
      </div>
      <div
        ref={creatureRef}
        className="companion-creature"
        style={{ width: snapshot.size, height: snapshot.size }}
        data-state={snapshot.state}
        data-hidden={snapshot.hidden}
        data-interactive={snapshot.interactive}
        data-mood={settings.care.enabled ? snapshot.mood : 'ok'}
        data-thought={snapshot.thought?.kind}
        title={snapshot.interactive ? settings.name : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerLeave={onPointerLeave}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={onContextMenu}
      >
        <div className="companion-inner" style={{ transform: `scale(${snapshot.scale})` }} aria-hidden="true">
          <CompanionSprite creature={settings.creature} state={snapshot.state} facing={snapshot.facing} customSrc={customSrc} />
        </div>
        {snapshot.focus !== null && !snapshot.hidden && (
          <span className="companion-focus-badge" data-phase={snapshot.focus}>
            {t(snapshot.focus === 'work' ? 'companion.focusBadge.work' : 'companion.focusBadge.break')}
          </span>
        )}
        {snapshot.thought !== null && snapshot.bubble === null && !snapshot.hidden && (
          <CompanionThought thought={snapshot.thought} name={settings.name} vertical={vertical} horizontal={horizontal} />
        )}
        {snapshot.bubble !== null && !snapshot.hidden && (
          <CompanionBubble
            bubble={snapshot.bubble}
            name={settings.name}
            vertical={vertical}
            horizontal={horizontal}
            onAnswer={answer}
          />
        )}
      </div>
      <div
        ref={basketFrontRef}
        className="companion-basket companion-basket--front"
        data-occupied={snapshot.inBasket}
        data-visible={snapshot.basketVisible}
        aria-hidden="true"
      >
        <BasketFront />
      </div>
      {settings.extraCreatures.map((id) => (
        <CompanionExtraCreature key={id} creatureId={id} settings={settings} apiClient={apiClient} vaultId={vaultId} />
      ))}
      {snapshot.bubble !== null && <LiveAnnouncement bubble={snapshot.bubble} name={settings.name} />}
      {menu !== null && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => { setMenu(null) }} onSelect={onMenuSelect} />
      )}
    </div>
  )
}
