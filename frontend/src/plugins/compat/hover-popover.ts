/**
 * Obsidian's `HoverPopover` and `PopoverState`.
 *
 * A plugin creates `new HoverPopover(parent, targetEl, waitTime?, staticPos?)` and fills
 * `hoverEl` (usually through `MarkdownRenderer.render`). After `waitTime` the popover is placed
 * next to `targetEl` (or at `staticPos`) and stays while the pointer is on the target, on the
 * popover or on a child popover opened from inside it; it hides a moment after the pointer left
 * all of them. Hover Editor builds on this class through its prototype (`nosuper(HoverPopover)`)
 * and overrides most of it, so every method here is a real one plugins can call or wrap.
 *
 * Behaviour and member names: official `obsidian.d.ts` (`HoverPopover`, `PopoverState`, values
 * from obsidian-typings) and Obsidian's observed behaviour (300 ms show and hide delays).
 *
 * @module hover-popover
 */
import { Component } from './component'
import { PopoverState as PopoverStateEnum } from './obsidian-api-extensions'

/** Obsidian's popover states (the enum `window.obsidian.PopoverState` publishes). */
const PopoverState = {
  Showing: PopoverStateEnum['Showing'] as number,
  Shown: PopoverStateEnum['Shown'] as number,
  Hiding: PopoverStateEnum['Hiding'] as number,
  Hidden: PopoverStateEnum['Hidden'] as number,
}

/** Something that owns at most one hover popover (`HoverParent`). */
export interface HoverParentLike {
  hoverPopover: HoverPopover | null
}

/** Default delay before showing, in ms (Obsidian's). */
const DEFAULT_WAIT_TIME = 300
/** Delay before hiding once the pointer has left, in ms. */
const HIDE_DELAY = 300
/** Gap between the target and the popover, in px. */
const GAP = 8

/** Popovers currently created and not hidden, oldest first. */
const activePopovers: HoverPopover[] = []

export class HoverPopover extends Component {
  /** The popover element. Plugins render their content into it. */
  hoverEl: HTMLElement
  parent: HoverParentLike | null
  targetEl: HTMLElement | null
  waitTime: number
  staticPos: { x: number; y: number } | null
  state: number = PopoverState.Showing
  /** Timer of the pending show or hide; 0 when none. */
  timer = 0
  /** Pointer is on the target element. */
  onTarget = false
  /** Pointer is on the popover. */
  onHover = false
  /** Something inside the popover has keyboard focus. */
  isFocused = false

  constructor(parent: HoverParentLike | null, targetEl: HTMLElement | null, waitTime?: number, staticPos?: { x: number; y: number } | null) {
    super()
    this.parent = parent
    this.targetEl = targetEl
    this.waitTime = waitTime ?? DEFAULT_WAIT_TIME
    this.staticPos = staticPos ?? null
    this.hoverEl = document.createElement('div')
    this.hoverEl.className = 'popover hover-popover'
    this.onMouseIn = this.onMouseIn.bind(this)
    this.onMouseOut = this.onMouseOut.bind(this)

    // A parent shows one popover at a time.
    if (parent) {
      parent.hoverPopover?.hide()
      parent.hoverPopover = this
    }
    if (targetEl) {
      targetEl.addEventListener('mouseover', this.onMouseIn)
      targetEl.addEventListener('mouseout', this.onMouseOut)
      this.onTarget = true
    }
    this.hoverEl.addEventListener('mouseover', (e) => { this.detect(e.target as Node); this.transition() })
    this.hoverEl.addEventListener('mouseout', (e) => { this.detect((e as MouseEvent).relatedTarget as Node | null); this.transition() })
    this.hoverEl.addEventListener('focusin', () => this.setIsFocused(true))
    this.hoverEl.addEventListener('focusout', (e) => {
      if (!this.hoverEl.contains((e as FocusEvent).relatedTarget as Node | null)) this.setIsFocused(false)
    })
    activePopovers.push(this)
    this.timer = window.setTimeout(() => this.show(), this.waitTime)
  }

  /** Popovers opened from inside this one (their target lies in `hoverEl`). */
  get childHovers(): HoverPopover[] {
    return activePopovers.filter((p) => p !== this && p.targetEl !== null && this.hoverEl.contains(p.targetEl))
  }

  /** Puts the popover on screen, unless its target has left the document meanwhile. */
  show(): void {
    this.timer = 0
    if (this.targetEl && !this.targetEl.isConnected) {
      this.hide()
      return
    }
    this.state = PopoverState.Shown
    const doc = this.targetEl?.ownerDocument ?? document
    doc.body.appendChild(this.hoverEl)
    this.position()
    this.onShow()
    this.load()
  }

  /** Called once the popover is shown. */
  onShow(): void {}

  /** Called once the popover is hidden. */
  onHide(): void {}

  /** Places the popover next to its target (below, else above), inside the window. */
  position(): void {
    const el = this.hoverEl
    const win = el.ownerDocument.defaultView ?? window
    el.style.position = 'fixed'
    let x: number
    let y: number
    if (this.staticPos) {
      ;({ x, y } = this.staticPos)
    } else if (this.targetEl) {
      const rect = this.targetEl.getBoundingClientRect()
      x = rect.left
      y = rect.bottom + GAP
      const height = el.offsetHeight
      if (y + height > win.innerHeight && rect.top - GAP - height >= 0) y = rect.top - GAP - height
    } else {
      x = GAP
      y = GAP
    }
    const width = el.offsetWidth
    x = Math.max(GAP, Math.min(x, win.innerWidth - width - GAP))
    y = Math.max(GAP, y)
    el.style.left = `${x}px`
    el.style.top = `${y}px`
  }

  onMouseIn(event: MouseEvent): void {
    this.detect(event.target as Node)
    this.transition()
  }

  onMouseOut(event: MouseEvent): void {
    this.detect(event.relatedTarget as Node | null)
    this.transition()
  }

  /** Records whether `el` (the node under the pointer) is on the target or the popover. */
  detect(el: Node | null): void {
    this.onTarget = !!el && !!this.targetEl && this.targetEl.contains(el)
    this.onHover = !!el && this.hoverEl.contains(el)
  }

  setIsFocused(isFocused: boolean): void {
    this.isFocused = isFocused
    this.transition()
  }

  shouldShowSelf(): boolean {
    return this.onTarget || this.onHover || this.isFocused
  }

  shouldShowChild(): boolean {
    return this.childHovers.some((child) => child.shouldShow())
  }

  shouldShow(): boolean {
    return this.shouldShowSelf() || this.shouldShowChild()
  }

  /** Moves between shown and hiding as the pointer comes and goes. */
  transition(): void {
    if (this.state === PopoverState.Hidden) return
    if (this.shouldShow()) {
      if (this.state === PopoverState.Hiding) {
        window.clearTimeout(this.timer)
        this.timer = 0
        this.state = PopoverState.Shown
      }
      return
    }
    if (this.state === PopoverState.Showing) {
      // Pointer left before the popover appeared: never show it.
      this.hide()
    } else if (this.state === PopoverState.Shown) {
      this.state = PopoverState.Hiding
      this.timer = window.setTimeout(() => {
        this.timer = 0
        if (this.shouldShow()) this.state = PopoverState.Shown
        else this.hide()
      }, HIDE_DELAY)
    }
  }

  /** Removes the popover and its children, and unloads it. */
  hide(): void {
    if (this.state === PopoverState.Hidden) return
    this.state = PopoverState.Hidden
    if (this.timer) window.clearTimeout(this.timer)
    this.timer = 0
    for (const child of this.childHovers) child.hide()
    this.hoverEl.remove()
    if (this.targetEl) {
      this.targetEl.removeEventListener('mouseover', this.onMouseIn)
      this.targetEl.removeEventListener('mouseout', this.onMouseOut)
    }
    const i = activePopovers.indexOf(this)
    if (i >= 0) activePopovers.splice(i, 1)
    if (this.parent?.hoverPopover === this) this.parent.hoverPopover = null
    this.onHide()
    this.unload()
  }
}

/** Test hook. */
export function __resetHoverPopoversForTests(): void {
  for (const p of [...activePopovers]) p.hide()
  activePopovers.length = 0
}
