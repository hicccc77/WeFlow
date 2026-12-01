import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactPortal } from 'react'
import { createPortal } from 'react-dom'
import { overlayHost } from '../overlay/overlay-host'
import { clippedBy, placeFloating, toRect, type FloatingPlacement } from '../overlay/position'
import { useOverlaySuppressed } from '../overlay/suppress'
import { usePresence } from '../overlay/use-presence'
import { visibleBounds } from '../overlay/visible-bounds'
import type { TooltipContent } from './tooltip-content'
import { TooltipBody } from './TooltipBody'
import '../overlay/overlay.css'
import './tooltip.css'

/** Where the tooltip sits, and whether its mark is out of sight (scrolled away or under a sticky bar). */
type ChartPlacement = FloatingPlacement & { detached: boolean }
const samePlace = (a: ChartPlacement | null, b: ChartPlacement) =>
  a !== null && a.left === b.left && a.top === b.top && a.side === b.side && a.arrow === b.arrow && a.detached === b.detached

/**
 * Chart tooltip driven by useChartHover: anchored to the active mark (never the cursor),
 * `aria-hidden`, and ignoring the pointer. Moving between marks slides it; it fades out
 * with the last content it showed. It flips within the part of the window where the mark
 * can be seen, and stays hidden while the mark is out of sight rather than clinging to the
 * window edge.
 */
export function ChartTooltip({ anchor, visible, accent = 'quantity', placement = 'top', content }: {
  anchor: Element | null
  visible: boolean
  /** Maps the 'ink' swatch. */
  accent?: 'quantity' | 'time' | 'people'
  /** Default 'top'; 'right' flips left when there is no room. */
  placement?: 'top' | 'right'
  content: TooltipContent | null
}): ReactPortal | null {
  const suppressed = useOverlaySuppressed()
  const show = visible && anchor !== null && content !== null && !suppressed
  const layerRef = useRef<HTMLDivElement | null>(null)
  const presence = usePresence(show, layerRef)
  const [shown, setShown] = useState<{ anchor: Element; content: TooltipContent } | null>(null)
  if (show && anchor && content && (!shown || shown.anchor !== anchor || shown.content !== content)) setShown({ anchor, content })
  const [place, setPlace] = useState<ChartPlacement | null>(null)
  const [settled, setSettled] = useState(false)
  const [, setViewportTick] = useState(0)
  if (presence !== 'open' && settled) setSettled(false)

  useLayoutEffect(() => {
    if ((presence !== 'measuring' && presence !== 'open') || !shown) return
    const layer = layerRef.current
    if (!layer || !shown.anchor.isConnected) return
    const anchor = toRect(shown.anchor.getBoundingClientRect()), bounds = visibleBounds(shown.anchor)
    const next = {
      ...placeFloating(anchor, { width: layer.offsetWidth, height: layer.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }, { placement, boundary: bounds }),
      detached: clippedBy(anchor, bounds)
    }
    // While hidden it keeps its last spot, so it never glides in from the window edge.
    setPlace(current => next.detached && current ? (current.detached ? current : { ...current, detached: true })
      : samePlace(current, next) ? current : next)
  })
  // The slide between marks starts only after the first placement has painted,
  // so a fresh tooltip never glides in from the corner.
  useEffect(() => {
    if (presence !== 'open') return
    const frame = requestAnimationFrame(() => setSettled(true))
    return () => cancelAnimationFrame(frame)
  }, [presence])
  useEffect(() => {
    if (presence === 'unmounted') return
    let frame = 0
    const onResize = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setViewportTick(tick => tick + 1))
    }
    window.addEventListener('resize', onResize)
    return () => { window.removeEventListener('resize', onResize); cancelAnimationFrame(frame) }
  }, [presence])

  if (presence === 'unmounted' || !shown || suppressed) return null
  const style = {
    '--ui-x': `${place?.left ?? 0}px`, '--ui-y': `${place?.top ?? 0}px`, '--ui-arrow': `${place?.arrow ?? 0}px`
  } as CSSProperties
  return createPortal(<div ref={layerRef} className="ui-tooltip" aria-hidden="true" data-chart="true"
    data-accent={accent === 'quantity' ? undefined : accent} data-state={presence} data-side={place?.side ?? placement}
    data-settled={settled ? 'true' : undefined} data-detached={place?.detached ? 'true' : undefined} style={style}>
    <TooltipBody {...shown.content} />
    <span className="ui-tooltip-arrow" aria-hidden="true" />
  </div>, overlayHost(shown.anchor))
}
