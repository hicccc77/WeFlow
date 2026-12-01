import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { usePresence as useMotionPresence } from 'motion/react'
import { cn } from '@/lib/utils'
import { containsEventTarget, overlayHost, ownerWindow } from './overlay-host'
import { outsideViewport, placeMenu, toRect, type MenuPlacement } from './position'
import { useOverlaySuppressed } from './suppress'
import { useDismiss } from './use-dismiss'
import { usePresence } from './use-presence'
import './overlay.css'
import './popover.css'

export type PopoverDismiss = 'escape' | 'outside' | 'focus-out' | 'scrolled-away' | 'suppressed'

/**
 * A floating panel under (or above) its anchor, portalled like Select's menu: inside an
 * open modal <dialog>, else into body. It measures itself, flips and clamps into the window,
 * follows scrolls, and reports Escape, an outside press, focus leaving it and the anchor,
 * or the anchor scrolling out of the window; the owner decides what closing means.
 */
export function PopoverLayer({ open, anchor, label, role = 'dialog', id, className, matchWidth = false, onDismiss, children }: {
  open: boolean
  anchor: RefObject<HTMLElement | null>
  label: string
  role?: 'dialog' | 'listbox' | 'presentation'
  id?: string
  className?: string
  /** At least as wide as the anchor (suggestion lists); otherwise the panel keeps its own width. */
  matchWidth?: boolean
  onDismiss(reason: PopoverDismiss): void
  children: ReactNode
}) {
  const suppressed = useOverlaySuppressed()
  const [parentPresent, safeToRemove] = useMotionPresence()
  const shown = open && !suppressed && parentPresent
  const layer = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [place, setPlace] = useState<MenuPlacement | null>(null)
  const presence = usePresence(shown, layer)
  useLayoutEffect(() => { if (!parentPresent && presence === 'unmounted') safeToRemove?.() }, [parentPresent, presence, safeToRemove])
  const frame = useRef(0)
  const dismiss = useRef(onDismiss)
  useLayoutEffect(() => { dismiss.current = onDismiss })
  if (shown && !host && anchor.current) setHost(overlayHost(anchor.current))
  useLayoutEffect(() => { if (open && suppressed) dismiss.current('suppressed') }, [open, suppressed])

  const position = useCallback(() => {
    const trigger = anchor.current, panel = layer.current
    if (!trigger || !panel) return
    const rect = toRect(trigger.getBoundingClientRect())
    const view = ownerWindow(trigger), viewport = { width: view.innerWidth, height: view.innerHeight }
    if (outsideViewport(rect, viewport)) { dismiss.current('scrolled-away'); return }
    // Measure the content's own height, not the cap from the last placement: content that grows
    // after opening (a list that finishes loading) must be able to claim more room.
    const cap = panel.style.maxHeight
    panel.style.maxHeight = 'none'
    const natural = { width: panel.offsetWidth, height: panel.offsetHeight }
    panel.style.maxHeight = cap
    const next = placeMenu(rect, natural, viewport, {
      placement: 'bottom-start', minWidth: matchWidth ? rect.width : 0, maxHeight: Math.max(natural.height, 120), minHeight: Math.min(natural.height, 120)
    })
    setPlace(current => current && current.left === next.left && current.top === next.top && current.width === next.width
      && current.maxHeight === next.maxHeight && current.side === next.side ? current : next)
  }, [anchor, matchWidth])
  // Measure on entry and again whenever the content may have changed size.
  useLayoutEffect(() => { if (presence === 'measuring' || presence === 'open') position() })
  const schedule = () => {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(position)
  }
  useDismiss(shown, {
    inside: [anchor, layer],
    onOutsidePress: () => dismiss.current('outside'),
    onEscape: event => { event.preventDefault(); event.stopPropagation(); dismiss.current('escape') },
    onScroll: schedule,
    onResize: schedule
  })
  if (presence === 'unmounted' || !host) return null
  const style = (presence === 'measuring' || !place ? { left: 0, top: 0 } : {
    left: place.left, top: place.top, maxHeight: place.maxHeight, minWidth: matchWidth ? place.width : undefined,
    '--ui-origin-x': `${place.originX}px`, '--ui-origin-y': place.side === 'top' ? '100%' : '0%'
  }) as CSSProperties
  // A presentation wrapper is not named; its listbox carries the name.
  return createPortal(<div ref={layer} id={id} className={cn('ui-popover', className)} role={role} aria-label={role === 'presentation' ? undefined : label}
    data-state={presence} data-side={place?.side ?? 'bottom'} style={style} inert={!shown} aria-hidden={!shown || undefined}
    onBlur={event => {
      if (!shown) return
      const next = event.relatedTarget
      if (containsEventTarget(layer.current, next) || containsEventTarget(anchor.current, next)) return
      // Focus left for another control (Tab, or a click that focused something else).
      if (next) dismiss.current('focus-out')
    }}>
    {children}
  </div>, host)
}
