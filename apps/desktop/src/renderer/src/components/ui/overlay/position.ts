/** Pure placement maths shared by Select menus and tooltips. Viewport coordinates in px. */
export type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number }
export type Viewport = { width: number; height: number }
export type Side = 'top' | 'bottom' | 'left' | 'right'

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
/** Like clamp, but the lower bound wins when the range is empty (a layer larger than the viewport). */
const clampStart = (v: number, lo: number, hi: number) => clamp(v, lo, Math.max(lo, hi))

export type MenuPlacement = { left: number; top: number; width: number; maxHeight: number; side: 'bottom' | 'top'; originX: number }

/**
 * Places a listbox menu under (or, when clearly better, above) its trigger.
 * `natural` is the menu's unconstrained size including its own padding and border.
 */
export function placeMenu(trigger: Rect, natural: { width: number; height: number }, viewport: Viewport, o: {
  placement: 'bottom-start' | 'bottom-end'; gap?: number; margin?: number
  minWidth?: number; maxHeight?: number; minHeight?: number
}): MenuPlacement {
  const gap = o.gap ?? 6, margin = o.margin ?? 12
  const minWidth = o.minWidth ?? 160, maxHeight = o.maxHeight ?? 320, minHeight = o.minHeight ?? 120
  const width = Math.max(0, Math.min(Math.max(trigger.width, minWidth, natural.width), viewport.width - 2 * margin))
  const preferredLeft = o.placement === 'bottom-end' ? trigger.right - width : trigger.left
  const left = clampStart(preferredLeft, margin, viewport.width - margin - width)
  const below = viewport.height - trigger.bottom - gap - margin
  const above = trigger.top - gap - margin
  const side = natural.height > below && above > below ? 'top' : 'bottom'
  const height = clamp(side === 'bottom' ? below : above, minHeight, maxHeight)
  const top = side === 'bottom' ? trigger.bottom + gap : trigger.top - gap - Math.min(natural.height, height)
  const originX = clamp(trigger.left + trigger.width / 2 - left, 0, width)
  return { left, top, width, maxHeight: height, side, originX }
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }

export type FloatingPlacement = { left: number; top: number; side: Side; arrow: number }

/**
 * Places a tooltip beside its anchor: the preferred side when it fits inside the margin,
 * else the opposite side when that fits, else whichever of the two has more room.
 * With a `boundary` (the part of the window where the anchor can be seen, e.g. below a
 * sticky bar), a side that fits inside it wins first, so the tooltip does not cover the
 * chrome around a scroller; when neither side fits there the viewport rule decides.
 * The cross axis centres on the anchor and clamps into the viewport; `arrow` is the
 * arrow's offset along the tooltip edge, kept `arrowPadding` away from the corners.
 */
export function placeFloating(anchor: Rect, size: { width: number; height: number }, viewport: Viewport, o: {
  placement: Side; gap?: number; margin?: number; arrowPadding?: number; boundary?: Rect
}): FloatingPlacement {
  const gap = o.gap ?? 8, margin = o.margin ?? 8, arrowPadding = o.arrowPadding ?? 12
  const roomIn = (box: { left: number; top: number; right: number; bottom: number }): Record<Side, number> => ({
    top: anchor.top - box.top - gap - margin,
    bottom: box.bottom - anchor.bottom - gap - margin,
    left: anchor.left - box.left - gap - margin,
    right: box.right - anchor.right - gap - margin
  })
  const room = roomIn({ left: 0, top: 0, right: viewport.width, bottom: viewport.height })
  const inside = o.boundary ? roomIn(o.boundary) : room
  const need = (side: Side) => side === 'top' || side === 'bottom' ? size.height : size.width
  const fits = (side: Side) => room[side] >= need(side)
  const fitsInside = (side: Side) => inside[side] >= need(side) && fits(side)
  const preferred = o.placement, opposite = OPPOSITE[preferred]
  const side = fitsInside(preferred) ? preferred : fitsInside(opposite) ? opposite
    : fits(preferred) ? preferred : fits(opposite) ? opposite : room[opposite] > room[preferred] ? opposite : preferred
  const centreX = anchor.left + anchor.width / 2, centreY = anchor.top + anchor.height / 2
  let left: number, top: number
  if (side === 'top' || side === 'bottom') {
    left = clampStart(centreX - size.width / 2, margin, viewport.width - margin - size.width)
    top = side === 'top' ? anchor.top - gap - size.height : anchor.bottom + gap
    top = clampStart(top, margin, viewport.height - margin - size.height)
  } else {
    top = clampStart(centreY - size.height / 2, margin, viewport.height - margin - size.height)
    left = side === 'left' ? anchor.left - gap - size.width : anchor.right + gap
    left = clampStart(left, margin, viewport.width - margin - size.width)
  }
  const arrow = side === 'top' || side === 'bottom'
    ? clampStart(centreX - left, arrowPadding, size.width - arrowPadding)
    : clampStart(centreY - top, arrowPadding, size.height - arrowPadding)
  return { left, top, side, arrow }
}

/** A DOMRect-like snapshot as a plain Rect. */
export function toRect(r: { left: number; top: number; right: number; bottom: number; width: number; height: number }): Rect {
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }
}

/** True when no part of `r` is inside the viewport. */
export function outsideViewport(r: Rect, viewport: Viewport) {
  return r.bottom <= 0 || r.right <= 0 || r.top >= viewport.height || r.left >= viewport.width
}

/** True when no part of `r` is inside `clip` (a scroller's visible box, say). */
export function clippedBy(r: Rect, clip: Rect) {
  return r.bottom <= clip.top || r.top >= clip.bottom || r.right <= clip.left || r.left >= clip.right
}
