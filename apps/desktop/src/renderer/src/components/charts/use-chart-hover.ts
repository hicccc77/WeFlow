import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent, type RefCallback
} from 'react'
import { clippedBy, toRect } from '../ui/overlay/position'
import { useOverlaySuppressed } from '../ui/overlay/suppress'
import { revealInBounds, visibleBounds } from '../ui/overlay/visible-bounds'
import type { TooltipContent } from '../ui/tooltip/tooltip-content'
import { activeTooltip, CHART_DWELL_MS, CHART_LEAVE_MS, TOOLTIP_SKIP_WINDOW_MS, type ActiveTooltipEntry } from '../ui/tooltip/tooltip-timing'
import { moveGridIndex, moveIndex1D, type ChartGrid } from './chart-hover'
import { tooltipText } from './chart-tooltips'

/** How the active mark was chosen: hovering, the arrow keys, or a click that pinned it. */
type HoverMode = 'pointer' | 'keyboard' | 'pinned'
type HoverState = { active: number | null; visible: boolean; mode: HoverMode }
const IDLE: HoverState = { active: null, visible: false, mode: 'pointer' }

export type ChartHoverOptions = {
  /** Number of marks; each mark carries `markProps(index)`. */
  count: number
  /** The chart title, used in the surface's accessible name. */
  label: string
  /** Marks laid out in two dimensions (heatmaps); omitted for 1-D charts. */
  grid?: ChartGrid
  /** The first keyboard stop; charts pass the index of their largest value. Default 0. */
  initialIndex?: number
  /** The tooltip for a mark; null shows no floating tooltip (the donut reads out in place). */
  content(index: number): TooltipContent | null
  /** The live-region sentence for a mark; defaults to the tooltip's text. */
  describe?(index: number): string
}

export type ChartSurfaceProps = {
  ref: RefCallback<HTMLElement>
  tabIndex: 0 | -1
  role: 'group'
  'aria-label': string
  'data-hovering'?: 'true'
  onPointerOver(event: ReactPointerEvent<HTMLElement>): void
  onPointerLeave(event: ReactPointerEvent<HTMLElement>): void
  onClick(event: ReactMouseEvent<HTMLElement>): void
  onKeyDown(event: ReactKeyboardEvent<HTMLElement>): void
  onFocus(event: FocusEvent<HTMLElement>): void
  onBlur(event: FocusEvent<HTMLElement>): void
}

export type ChartHover = {
  /** The highlighted mark while it is shown, else null. */
  active: number | null
  visible: boolean
  pinned: boolean
  /** The element the tooltip points at: `[data-anchor=i]` when present, else the mark. */
  anchor: Element | null
  content: TooltipContent | null
  /** The active mark's sentence on keyboard focus and keyboard moves; render it in a polite live region beside the surface. */
  liveText: string
  surfaceProps: ChartSurfaceProps
  markProps(index: number): { 'data-index': number; 'data-active'?: 'true' }
}

const now = () => performance.now()

/**
 * Hover, click-to-pin and arrow-key exploration of one chart's marks (§4.7). Pointer events are
 * delegated from the surface to the nearest `[data-index]`. The first mark appears after a
 * short dwell, later marks at once; leaving hides it after 80 ms. One floating tooltip shows
 * at a time across the app, and nothing shows while overlays are suppressed (image export).
 */
export function useChartHover(o: ChartHoverOptions): ChartHover {
  const suppressed = useOverlaySuppressed()
  const [state, setState] = useState<HoverState>(IDLE)
  const [liveText, setLiveText] = useState('')
  const [anchor, setAnchor] = useState<Element | null>(null)
  const [, setTick] = useState(0)
  const stateRef = useRef<HoverState>(IDLE)
  const surfaceRef = useRef<HTMLElement | null>(null)
  const latest = useRef({ o, suppressed })
  useLayoutEffect(() => { latest.current = { o, suppressed } })

  const [control] = useState(() => {
    let dwell: number | undefined, leave: number | undefined, frame = 0, speech = 0
    let lastHiddenAt = Number.NEGATIVE_INFINITY
    /** After a click un-pins a mark, hovering that same mark does not reopen it. */
    let blocked: number | null = null
    /** Where the arrow keys continue from after Escape; reset when focus leaves. */
    let cursor: number | null = null
    const c = {
      scrollPending: false,
      // A pinned or keyboard-chosen mark does not make the next tooltip skip its delay.
      entry: { close: () => c.hide(), sticky: () => stateRef.current.visible && stateRef.current.mode !== 'pointer' } as ActiveTooltipEntry,
      clearTimers() {
        window.clearTimeout(dwell); window.clearTimeout(leave)
        dwell = leave = undefined
      },
      commit(next: HoverState) { stateRef.current = next; setState(next) },
      show(index: number, mode: HoverMode) {
        c.clearTimers()
        blocked = null
        const current = stateRef.current
        if (current.visible && current.active === index && current.mode === mode) return
        c.commit({ active: index, visible: true, mode })
      },
      hide() {
        c.clearTimers()
        if (!stateRef.current.visible) return
        lastHiddenAt = now()
        c.commit(IDLE)
      },
      reset() { c.hide(); blocked = null; cursor = null },
      replace() {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => setTick(tick => tick + 1))
      },
      dispose() { c.clearTimers(); cancelAnimationFrame(frame); cancelAnimationFrame(speech) },
      /** Reads the mark out in the live region; clearing first re-announces an unchanged sentence. */
      announce(index: number) {
        const options = latest.current.o
        const content = options.describe ? null : options.content(index)
        const text = options.describe?.(index) ?? (content ? tooltipText(content) : '')
        cancelAnimationFrame(speech)
        setLiveText('')
        speech = requestAnimationFrame(() => setLiveText(text))
      },
      /** A keyboard-chosen mark that scrolled out of sight (or under a sticky bar) hides; the cursor stays. */
      markHidden(): boolean {
        const surface = surfaceRef.current, active = stateRef.current.active
        const mark = surface && active !== null
          ? surface.querySelector(`[data-anchor="${active}"]`) ?? surface.querySelector(`[data-index="${active}"]`)
          : null
        return !mark || clippedBy(toRect(mark.getBoundingClientRect()), visibleBounds(mark))
      },
      markIndex(target: EventTarget | null): number | null {
        const surface = surfaceRef.current
        if (!surface || !(target instanceof Element)) return null
        const mark = target.closest('[data-index]')
        if (!mark || !surface.contains(mark)) return null
        const index = Number(mark.getAttribute('data-index'))
        return Number.isInteger(index) && index >= 0 && index < latest.current.o.count ? index : null
      },
      initial() {
        const { count, initialIndex = 0 } = latest.current.o
        return Math.min(count - 1, Math.max(0, initialIndex))
      },
      clampCursor(count: number) { if (cursor !== null && cursor >= count) cursor = null },
      setSurface: ((node: HTMLElement | null) => { surfaceRef.current = node }) as RefCallback<HTMLElement>,
      onPointerOver(event: ReactPointerEvent<HTMLElement>) {
        if (latest.current.suppressed || event.pointerType === 'touch') return
        window.clearTimeout(leave); leave = undefined
        const index = c.markIndex(event.target)
        // Gaps between marks keep whatever is showing, so the tooltip never flickers.
        if (index === null) return
        const current = stateRef.current
        if (current.visible && current.mode === 'pinned') return
        if (blocked === index) return
        blocked = null
        if (current.visible) { c.show(index, 'pointer'); return }
        const at = now()
        const warmth = Math.max(lastHiddenAt, activeTooltip.warmth(c.entry, at))
        if (at - warmth < TOOLTIP_SKIP_WINDOW_MS) { c.show(index, 'pointer'); return }
        window.clearTimeout(dwell)
        dwell = window.setTimeout(() => { dwell = undefined; c.show(index, 'pointer') }, CHART_DWELL_MS)
      },
      onPointerLeave(event: ReactPointerEvent<HTMLElement>) {
        if (event.pointerType === 'touch') return
        window.clearTimeout(dwell); dwell = undefined
        blocked = null
        const current = stateRef.current
        if (!current.visible || current.mode !== 'pointer') return
        window.clearTimeout(leave)
        leave = window.setTimeout(() => { leave = undefined; c.hide() }, CHART_LEAVE_MS)
      },
      onClick(event: ReactMouseEvent<HTMLElement>) {
        if (latest.current.suppressed) return
        const index = c.markIndex(event.target)
        const current = stateRef.current
        const pinned = current.visible && current.mode === 'pinned'
        if (index === null) { if (pinned) c.hide(); return }
        if (pinned && current.active === index) { c.hide(); blocked = index; return }
        cursor = index
        c.show(index, 'pinned')
      },
      onFocus(event: FocusEvent<HTMLElement>) {
        if (latest.current.suppressed || event.target !== event.currentTarget || latest.current.o.count <= 0) return
        // Focus from a mouse press is not keyboard exploration; the click decides what shows.
        if (!event.currentTarget.matches(':focus-visible')) return
        const index = cursor ?? c.initial()
        cursor = index
        // The first stop may sit outside a sideways scroller (a calendar peak in November).
        c.scrollPending = true
        c.show(index, 'keyboard')
        c.announce(index)
      },
      onBlur(event: FocusEvent<HTMLElement>) {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) return
        cursor = null
        c.hide()
      },
      onKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
        const { o: options, suppressed: off } = latest.current
        if (off || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || options.count <= 0) return
        const current = stateRef.current
        const from = current.visible && current.active !== null ? current.active : cursor ?? c.initial()
        const next = options.grid ? moveGridIndex(event.key, from, options.grid, options.count) : moveIndex1D(event.key, from, options.count)
        if (next === null) return
        if (next === 'clear') {
          if (!current.visible) return
          event.preventDefault()
          event.stopPropagation()
          c.hide()
          return
        }
        event.preventDefault()
        cursor = next
        c.scrollPending = true
        c.show(next, 'keyboard')
        c.announce(next)
      }
    }
    return c
  })

  const count = o.count
  useEffect(() => {
    control.clampCursor(count)
    const active = stateRef.current.active
    if (active !== null && active >= count) control.hide()
  }, [count, control])
  useLayoutEffect(() => { if (suppressed) control.reset() }, [suppressed, control])
  useEffect(() => () => control.dispose(), [control])

  const visible = state.visible && !suppressed && state.active !== null && state.active < count
  const active = visible ? state.active : null
  const contentFor = o.content
  const content = useMemo(() => active === null ? null : contentFor(active), [active, contentFor])

  // The anchor is read from the committed DOM, so it is never a stale or detached node.
  useLayoutEffect(() => {
    const surface = surfaceRef.current
    const next = surface && active !== null
      ? surface.querySelector(`[data-anchor="${active}"]`) ?? surface.querySelector(`[data-index="${active}"]`)
      : null
    setAnchor(current => current === next ? current : next)
    if (control.scrollPending) {
      control.scrollPending = false
      if (next) {
        revealInBounds(next)
        // Place the tooltip again once the scroll has landed.
        control.replace()
      }
    }
  })

  // One floating tooltip at a time: showing this one closes any other, and vice versa.
  const floating = visible && content !== null
  useLayoutEffect(() => {
    if (!floating) return
    const entry = control.entry
    activeTooltip.claim(entry, now())
    return () => activeTooltip.release(entry, now())
  }, [floating, control])

  // While something shows: Escape hides it, a press outside drops a pin, scrolling hides a
  // hovered or pinned mark (a keyboard-chosen one follows the page while it can be seen, and
  // hides once it scrolls away or under a sticky bar), resizing re-places it.
  useEffect(() => {
    if (!visible) return
    const surface = surfaceRef.current
    const press = (event: PointerEvent) => {
      if (stateRef.current.mode !== 'pinned') return
      if (!(event.target instanceof Node && surface?.contains(event.target))) control.hide()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !stateRef.current.visible) return
      control.hide()
      event.preventDefault()
      event.stopPropagation()
    }
    const scroll = (event: Event) => {
      const target = event.target
      if (!surface || !(target === document || (target instanceof Node && (target.contains(surface) || surface.contains(target))))) return
      if (stateRef.current.mode === 'keyboard' && !control.markHidden()) control.replace()
      else control.hide()
    }
    // The pointer cannot be tracked once the window loses focus; pins and keyboard stops stay.
    const blur = () => { if (stateRef.current.mode === 'pointer') control.hide() }
    document.addEventListener('pointerdown', press, true)
    document.addEventListener('keydown', key, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', control.replace)
    window.addEventListener('blur', blur)
    return () => {
      document.removeEventListener('pointerdown', press, true)
      document.removeEventListener('keydown', key, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', control.replace)
      window.removeEventListener('blur', blur)
    }
  }, [visible, control])

  return {
    active,
    visible,
    pinned: visible && state.mode === 'pinned',
    anchor: visible ? anchor : null,
    content,
    liveText,
    surfaceProps: {
      ref: control.setSurface,
      tabIndex: count > 0 ? 0 : -1,
      role: 'group',
      'aria-label': `${o.label}，可用方向键逐个查看`,
      'data-hovering': visible ? 'true' : undefined,
      onPointerOver: control.onPointerOver,
      onPointerLeave: control.onPointerLeave,
      onClick: control.onClick,
      onKeyDown: control.onKeyDown,
      onFocus: control.onFocus,
      onBlur: control.onBlur
    },
    markProps: (index: number) => ({ 'data-index': index, 'data-active': active === index ? 'true' : undefined })
  }
}
