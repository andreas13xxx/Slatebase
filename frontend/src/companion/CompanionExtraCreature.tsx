/**
 * A further creature that lives next to the main one. It has its own state
 * machine and wanders, sleeps and plays on its own, but never speaks, cannot be
 * clicked and keeps no reminders, counters or progress.
 *
 * @module companion/CompanionExtraCreature
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CompanionSettings, IApiClient } from '../api'
import { onCompanionNotification } from './companionBridge'
import { CompanionController, type CompanionEnv } from './companionController'
import { CompanionSprite } from './CompanionSprite'
import { extraCreatureSettings } from './extraCreatureSettings'
import { emptyRuntime } from './reminders'
import { createDomEnv } from './zones'
import { useCustomCreatureSrc } from './useCustomCreatureSrc'

const MIN_FRAME_MS = 33
const MAX_FRAME_MS = 100


/** Environment of a side creature: the page's geometry, but nothing is read or saved. */
function extraEnv(base: CompanionEnv): CompanionEnv {
  const env: CompanionEnv = {
    ...base,
    isDailyNoteMissing: () => Promise.resolve(false),
    loadRuntime: () => emptyRuntime(),
    saveRuntime: () => undefined,
    loadWords: () => undefined,
    saveWords: () => undefined,
    saveProgress: () => undefined,
  }
  // The main creature owns these; leaving them out switches the features off here.
  delete env.loadOpenTasks
  delete env.pickNoteOfDay
  delete env.playSound
  delete env.saveDone
  // Basket and ball of yarn belong to the main creature.
  delete env.props
  return env
}

/** Props of {@link CompanionExtraCreature}. */
export interface CompanionExtraCreatureProps {
  creatureId: string
  settings: CompanionSettings
  apiClient: IApiClient
  vaultId: string
}

/** One side creature. */
export function CompanionExtraCreature({ creatureId, settings, apiClient, vaultId }: CompanionExtraCreatureProps) {
  const own = useMemo(() => extraCreatureSettings(settings, creatureId), [settings, creatureId])
  const [controller] = useState(() => new CompanionController(extraEnv(createDomEnv({ apiClient, vaultId })), own))
  const snapshot = useSyncExternalStore(controller.subscribe.bind(controller), controller.getSnapshot)
  const customSrc = useCustomCreatureSrc(creatureId, apiClient, vaultId)
  const [node, setNode] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    const query = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null
    controller.configure(own, query?.matches ?? false)
  }, [controller, own])

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    const loop = (ts: number) => {
      frame = requestAnimationFrame(loop)
      const dt = ts - last
      if (dt < MIN_FRAME_MS) return
      last = ts
      controller.tick(Math.min(dt, MAX_FRAME_MS))
      if (node !== null) {
        const p = controller.getPosition()
        node.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`
        node.style.clipPath = controller.getClip() ?? ''
      }
    }
    const onVisibility = () => {
      controller.setPageVisible(!document.hidden)
      if (document.hidden) cancelAnimationFrame(frame)
      else {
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
  }, [controller, node])

  useEffect(() => {
    const onKey = () => { controller.notifyKey() }
    const onPointer = (e: PointerEvent) => { controller.notifyPointer({ x: e.clientX, y: e.clientY }) }
    const onInput = () => { controller.notifyInput() }
    window.addEventListener('keydown', onKey, { capture: true, passive: true })
    window.addEventListener('pointermove', onPointer, { passive: true })
    window.addEventListener('pointerdown', onInput, { capture: true, passive: true })
    const off = onCompanionNotification((n) => { if (n === 'noteSaved' || n === 'noteCreated') controller.notify(n) })
    return () => {
      window.removeEventListener('keydown', onKey, { capture: true })
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('pointerdown', onInput, { capture: true })
      off()
    }
  }, [controller])

  return (
    <div
      ref={setNode}
      className="companion-creature companion-creature--extra"
      style={{ width: snapshot.size, height: snapshot.size }}
      data-state={snapshot.state}
      data-hidden={snapshot.hidden}
      data-interactive="false"
    >
      <div className="companion-inner" style={{ transform: `scale(${snapshot.scale})` }} aria-hidden="true">
        <CompanionSprite creature={creatureId} state={snapshot.state} facing={snapshot.facing} customSrc={customSrc} />
      </div>
    </div>
  )
}
