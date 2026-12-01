import {
  Children, cloneElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState,
  type CSSProperties, type FocusEvent, type MouseEvent, type PointerEvent as ReactPointerEvent,
  type ReactElement, type ReactNode, type Ref, type RefCallback, type RefObject
} from 'react'
import { createPortal } from 'react-dom'
import { containsEventTarget, overlayHost, ownerWindow } from '../overlay/overlay-host'
import { clippedBy, placeFloating, toRect, type FloatingPlacement, type Side } from '../overlay/position'
import { useOverlaySuppressed } from '../overlay/suppress'
import { useDismiss } from '../overlay/use-dismiss'
import { usePresence } from '../overlay/use-presence'
import { visibleBounds } from '../overlay/visible-bounds'
import { describeTooltipContent, isTooltipContent, type TooltipContent } from './tooltip-content'
import { activeTooltip, TOOLTIP_OPEN_DELAY_MS, tooltipShown, tooltipStep, type ActiveTooltipEntry, type TipEvent, type TipPhase } from './tooltip-timing'
import { TooltipBody } from './TooltipBody'
import '../overlay/overlay.css'
import './tooltip.css'

export type { TooltipContent, TooltipRow, TooltipSwatch } from './tooltip-content'

type TooltipOptions = {
  content: ReactNode | TooltipContent
  placement?: Side
  delay?: number
  maxWidth?: number
  disabled?: boolean
  onlyWhenTruncated?: boolean
  /** InfoHint: a click pins the tooltip open instead of dismissing it. */
  pinnable?: boolean
}

type TriggerHandlers = {
  onPointerEnter(event: ReactPointerEvent<HTMLElement>): void
  onPointerLeave(event: ReactPointerEvent<HTMLElement>): void
  onPointerDown(event: ReactPointerEvent<HTMLElement>): void
  onClick(event: MouseEvent<HTMLElement>): void
  onFocus(event: FocusEvent<HTMLElement>): void
  onBlur(event: FocusEvent<HTMLElement>): void
}

const now = () => performance.now()
/** Cut off sideways (ellipsis) or below a line clamp; a pixel or two of rounding is not a hidden line. */
const isTruncated = (el: Element) => el.scrollWidth > el.clientWidth || el.scrollHeight - el.clientHeight > 2
const samePlace = (a: FloatingPlacement | null, b: FloatingPlacement) =>
  a !== null && a.left === b.left && a.top === b.top && a.side === b.side && a.arrow === b.arrow

/** Renders string or structured content through TooltipBody; any other node as is. */
export function tooltipBody(content: ReactNode | TooltipContent): ReactNode {
  if (typeof content === 'string' || typeof content === 'number') return <TooltipBody text={String(content)} />
  if (isTooltipContent(content)) return <TooltipBody {...content} />
  return content as ReactNode
}

/**
 * Hover/focus behaviour, placement and the floating layer of one tooltip trigger.
 * The layer is `aria-hidden`; callers describe the trigger through a hidden span.
 */
export function useTooltip(o: TooltipOptions) {
  const placement = o.placement ?? 'top'
  const maxWidth = o.maxWidth ?? 280
  const pinnable = o.pinnable === true
  const suppressed = useOverlaySuppressed() || o.disabled === true
  const [phase, setPhase] = useState<TipPhase>('closed')
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [place, setPlace] = useState<FloatingPlacement | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)
  const layerRef = useRef<HTMLDivElement | null>(null)
  const phaseRef = useRef<TipPhase>('closed')
  const blocked = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const frame = useRef(0)
  const settings = useRef({ delay: o.delay ?? TOOLTIP_OPEN_DELAY_MS, suppressed, onlyWhenTruncated: o.onlyWhenTruncated === true })
  useLayoutEffect(() => {
    settings.current = { delay: o.delay ?? TOOLTIP_OPEN_DELAY_MS, suppressed, onlyWhenTruncated: o.onlyWhenTruncated === true }
  })

  const [control] = useState(() => {
    const clearTimer = () => { window.clearTimeout(timer.current); timer.current = undefined }
    const entry: ActiveTooltipEntry = {
      close: () => apply('closed', false),
      // A pin, or the tip of the focused trigger, is replaced only after the usual delay.
      sticky: () => phaseRef.current === 'pinned'
        || (phaseRef.current === 'open' && triggerRef.current !== null && triggerRef.current.matches(':focus-visible'))
    }
    function apply(next: TipPhase, stamp = true) {
      const previous = phaseRef.current
      if (next === previous) return
      phaseRef.current = next
      if (next === 'closed') clearTimer()
      if (!tooltipShown(previous) && tooltipShown(next)) {
        setHost(overlayHost(triggerRef.current))
        activeTooltip.claim(entry, now())
      } else if (tooltipShown(previous) && !tooltipShown(next)) {
        if (stamp) activeTooltip.release(entry, now())
        else if (activeTooltip.current === entry) activeTooltip.current = null
      }
      setPhase(next)
    }
    function dispatch(event: TipEvent) {
      const at = now(), previous = phaseRef.current
      const step = tooltipStep(previous, event, {
        now: at, lastClosedAt: activeTooltip.warmth(entry, at), delay: settings.current.delay,
        blocked: blocked.current, suppressed: settings.current.suppressed
      })
      blocked.current = step.blocked
      if (step.phase !== previous || step.timerMs !== null) clearTimer()
      apply(step.phase)
      if (step.timerMs === 0) dispatch('timer')
      else if (step.timerMs !== null) timer.current = window.setTimeout(() => { timer.current = undefined; dispatch('timer') }, step.timerMs)
    }
    return { entry, apply, dispatch, clearTimer }
  })

  useEffect(() => { if (suppressed) control.dispatch('suppress') }, [suppressed, control])
  useEffect(() => () => {
    control.clearTimer()
    cancelAnimationFrame(frame.current)
    if (activeTooltip.current === control.entry) activeTooltip.release(control.entry, now())
  }, [control])

  const visible = tooltipShown(phase) && !suppressed
  const presence = usePresence(visible, layerRef)

  const replace = useCallback(() => {
    const trigger = triggerRef.current, layer = layerRef.current
    if (!trigger || !layer) return
    const next = placeFloating(toRect(trigger.getBoundingClientRect()), { width: layer.offsetWidth, height: layer.offsetHeight },
      { width: ownerWindow(trigger).innerWidth, height: ownerWindow(trigger).innerHeight }, { placement, boundary: visibleBounds(trigger) })
    setPlace(current => samePlace(current, next) ? current : next)
  }, [placement])
  // Measure on entry and again whenever the content may have changed size.
  useLayoutEffect(() => { if (presence === 'measuring' || presence === 'open') replace() })
  /**
   * After a scroll or resize: follow the trigger while it can be seen. Once it has scrolled
   * out of its scroller or under a sticky bar, a pin closes instead of clinging to the
   * window edge over the page chrome.
   */
  const follow = useCallback(() => {
    const trigger = triggerRef.current
    if (trigger && tooltipShown(phaseRef.current) && clippedBy(toRect(trigger.getBoundingClientRect()), visibleBounds(trigger))) control.dispatch('escape')
    else replace()
  }, [replace, control])
  const schedule = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(follow)
  }

  useDismiss(phase !== 'closed', {
    inside: [triggerRef, layerRef],
    onEscape: event => {
      const wasShown = tooltipShown(phaseRef.current)
      control.dispatch('escape')
      if (wasShown && !tooltipShown(phaseRef.current)) { event.preventDefault(); event.stopPropagation() }
    },
    onScroll: event => {
      const trigger = triggerRef.current, target = event.target
      if (!trigger || !(target === trigger.ownerDocument || containsEventTarget(target as Element | null, trigger))) return
      if (phaseRef.current === 'pinned') schedule()
      else control.dispatch('scroll')
    },
    onOutsidePress: () => control.dispatch('outside-press'),
    onResize: schedule
  })

  const handlers: TriggerHandlers = {
    onPointerEnter: event => {
      if (event.pointerType === 'touch') return
      if (settings.current.onlyWhenTruncated && !isTruncated(event.currentTarget)) return
      control.dispatch('trigger-enter')
    },
    onPointerLeave: event => { if (event.pointerType !== 'touch') control.dispatch('trigger-leave') },
    onPointerDown: event => {
      if (pinnable) return
      control.dispatch('press')
      // Touch never sends a hover leave, so it must not leave the press block behind.
      if (event.pointerType === 'touch') control.dispatch('trigger-leave')
    },
    onClick: () => { if (pinnable) control.dispatch('click-pin') },
    onFocus: event => {
      if (!event.currentTarget.matches(':focus-visible')) return
      if (settings.current.onlyWhenTruncated && !isTruncated(event.currentTarget)) return
      control.dispatch('focus-visible')
    },
    onBlur: () => control.dispatch('blur')
  }

  const setTrigger = useCallback((node: HTMLElement | null) => { triggerRef.current = node }, [])
  const style = {
    '--ui-x': `${place?.left ?? 0}px`, '--ui-y': `${place?.top ?? 0}px`,
    '--ui-arrow': `${place?.arrow ?? 0}px`, '--ui-tooltip-max': `${maxWidth}px`
  } as CSSProperties
  const layer = presence !== 'unmounted' && host && !suppressed ? createPortal(
    <div ref={layerRef} className="ui-tooltip" aria-hidden="true" data-state={presence} data-side={place?.side ?? placement} style={style}
      onPointerEnter={event => { if (event.pointerType !== 'touch') control.dispatch('surface-enter') }}
      onPointerLeave={event => { if (event.pointerType !== 'touch') control.dispatch('surface-leave') }}
      // A press on the surface must not blur the trigger, which would close a pinned InfoHint.
      onMouseDown={event => event.preventDefault()}>
      {tooltipBody(o.content)}
      <span className="ui-tooltip-arrow" aria-hidden="true" />
    </div>, host) : null

  return { phase, shown: visible, triggerRef, setTrigger, handlers, layer }
}

type TriggerProps = Partial<TriggerHandlers> & { ref?: Ref<HTMLElement>; 'aria-describedby'?: string }

function chain<E>(own: ((event: E) => void) | undefined, ours: (event: E) => void) {
  return (event: E) => { own?.(event); ours(event) }
}

function useMergedRef<T>(outer: Ref<T> | undefined, inner: RefObject<T | null>): RefCallback<T> {
  return useCallback((node: T | null) => {
    inner.current = node
    if (typeof outer === 'function') {
      const cleanup = outer(node)
      if (typeof cleanup === 'function') return () => { inner.current = null; cleanup() }
    } else if (outer) outer.current = node
    return undefined
  }, [outer, inner])
}

/** Hover/focus tooltip around one element. Merges the child's ref and handlers (React 19 ref-as-prop). */
export function Tooltip({ content, children, placement = 'top', delay, describe = true, srText, onlyWhenTruncated, maxWidth = 280, disabled }: {
  /** A TooltipContent renders TooltipBody. */
  content: ReactNode | TooltipContent
  /** Exactly one focusable or hoverable element. */
  children: ReactElement
  placement?: Side
  /** Default TOOLTIP_OPEN_DELAY_MS (350). */
  delay?: number
  /** Default true: the trigger gets aria-describedby → a hidden span with srText. */
  describe?: boolean
  /** Defaults to the content when it is a string (or a sentence built from TooltipContent). */
  srText?: string
  /** Opens only when child.scrollWidth > child.clientWidth. */
  onlyWhenTruncated?: boolean
  /** Default 280. */
  maxWidth?: number
  disabled?: boolean
}) {
  const tip = useTooltip({ content, placement, delay, maxWidth, disabled, onlyWhenTruncated })
  const descriptionId = useId()
  const description = srText ?? (typeof content === 'string' ? content : isTooltipContent(content) ? describeTooltipContent(content) : undefined)
  const described = describe && !!description
  const child = Children.only(children) as ReactElement<TriggerProps>
  const props = child.props
  const ref = useMergedRef<HTMLElement>(props.ref, tip.triggerRef)
  const trigger = cloneElement(child, {
    ref,
    'aria-describedby': described ? [props['aria-describedby'], descriptionId].filter(Boolean).join(' ') : props['aria-describedby'],
    onPointerEnter: chain(props.onPointerEnter, tip.handlers.onPointerEnter),
    onPointerLeave: chain(props.onPointerLeave, tip.handlers.onPointerLeave),
    onPointerDown: chain(props.onPointerDown, tip.handlers.onPointerDown),
    onClick: chain(props.onClick, tip.handlers.onClick),
    onFocus: chain(props.onFocus, tip.handlers.onFocus),
    onBlur: chain(props.onBlur, tip.handlers.onBlur)
  })
  return <>
    {trigger}
    {described && <span id={descriptionId} hidden>{description}</span>}
    {tip.layer}
  </>
}
