import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { containsEventTarget } from './overlay-host'

export type DismissHandlers = {
  /** Elements that count as inside: the trigger and the floating layer. */
  inside: readonly RefObject<Element | null>[]
  /** Capture-phase pointerdown outside every `inside` element. */
  onOutsidePress?(event: PointerEvent): void
  /** Capture-phase Escape keydown anywhere in the document. */
  onEscape?(event: KeyboardEvent): void
  /** Capture-phase scroll of any element or the document, except inside an `inside` element. */
  onScroll?(event: Event): void
  onResize?(): void
  /** The window lost focus (another app or an iframe took it). */
  onWindowBlur?(): void
}

/** Global listeners for a floating layer, attached only while `active`. Handlers may change every render. */
export function useDismiss(active: boolean, handlers: DismissHandlers) {
  const latest = useRef(handlers)
  useLayoutEffect(() => { latest.current = handlers })
  useEffect(() => {
    if (!active) return
    const anchor = latest.current.inside.find(ref => ref.current)?.current
    const doc = anchor?.ownerDocument ?? document, view = doc.defaultView ?? window
    const inside = (target: EventTarget | null) =>
      latest.current.inside.some(ref => containsEventTarget(ref.current, target))
    const press = (event: PointerEvent) => { if (!inside(event.target)) latest.current.onOutsidePress?.(event) }
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') latest.current.onEscape?.(event) }
    const scroll = (event: Event) => { if (!inside(event.target)) latest.current.onScroll?.(event) }
    const resize = () => latest.current.onResize?.()
    const blur = () => latest.current.onWindowBlur?.()
    doc.addEventListener('pointerdown', press, true)
    doc.addEventListener('keydown', key, true)
    doc.addEventListener('scroll', scroll, true)
    view.addEventListener('resize', resize)
    view.addEventListener('blur', blur)
    return () => {
      doc.removeEventListener('pointerdown', press, true)
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('scroll', scroll, true)
      view.removeEventListener('resize', resize)
      view.removeEventListener('blur', blur)
    }
  }, [active])
}
