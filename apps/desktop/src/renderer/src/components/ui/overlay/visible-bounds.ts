import { clamp, type Rect } from './position'

type Box = { left: number; top: number; right: number; bottom: number }

const clips = (style: CSSStyleDeclaration) => style.overflowX !== 'visible' || style.overflowY !== 'visible'
const scrollsY = (style: CSSStyleDeclaration) => style.overflowY === 'auto' || style.overflowY === 'scroll'

/**
 * The sticky (or fixed) element inside `scroller`, not holding `anchor`, that is topmost at the
 * point, if any. Layers outside the scroller (a tooltip portalled to body) are looked through.
 */
function stickyAt(scroller: Element, anchor: Element, x: number, y: number): Element | null {
  const hit = anchor.ownerDocument.elementsFromPoint(x, y).find(node => node !== scroller && scroller.contains(node))
  if (!hit || hit.contains(anchor)) return null
  for (let node: Element | null = hit; node && node !== scroller; node = node.parentElement) {
    const position = getComputedStyle(node).position
    if (position === 'sticky' || position === 'fixed') return node.contains(anchor) ? null : node
  }
  return null
}

/**
 * The part of the window where `el` can be seen: inside the viewport and every ancestor that
 * clips its overflow, and clear of a sticky bar stuck to the top or bottom of a scroller
 * (probed at the element's centre line). Tooltips flip within it, and a pinned or
 * keyboard-chosen tooltip hides once its anchor leaves it.
 */
export function visibleBounds(el: Element): Rect {
  const document = el.ownerDocument
  const box: Box = { left: 0, top: 0, right: (el.ownerDocument.defaultView ?? window).innerWidth, bottom: (el.ownerDocument.defaultView ?? window).innerHeight }
  const own = el.getBoundingClientRect()
  for (let node = el.parentElement; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
    const style = getComputedStyle(node)
    // Overflow does not apply to inline boxes or to elements without a box.
    if (clips(style) && style.display !== 'contents' && style.display !== 'inline') {
      const r = node.getBoundingClientRect()
      // The padding box: borders and scrollbars hide content too.
      const left = r.left + node.clientLeft, top = r.top + node.clientTop
      box.left = Math.max(box.left, left)
      box.top = Math.max(box.top, top)
      box.right = Math.min(box.right, node.clientWidth > 0 ? left + node.clientWidth : r.right)
      box.bottom = Math.min(box.bottom, node.clientHeight > 0 ? top + node.clientHeight : r.bottom)
      if (scrollsY(style) && box.bottom - box.top > 2 && box.right - box.left > 2) {
        const x = clamp(own.left + own.width / 2, box.left + 1, box.right - 1)
        const above = stickyAt(node, el, x, box.top + 1)
        if (above) box.top = Math.max(box.top, above.getBoundingClientRect().bottom)
        const below = box.bottom - box.top > 2 ? stickyAt(node, el, x, box.bottom - 1) : null
        if (below) box.bottom = Math.min(box.bottom, below.getBoundingClientRect().top)
      }
    }
    // Ancestors do not clip a fixed element (a modal dialog, a popover).
    if (style.position === 'fixed') break
  }
  const width = Math.max(0, box.right - box.left), height = Math.max(0, box.bottom - box.top)
  return { left: box.left, top: box.top, right: box.left + width, bottom: box.top + height, width, height }
}

/**
 * Scrolls `el` into view (nearest edge) in every scroller, then clear of a sticky bar that
 * still covers it, which `scrollIntoView` alone does not know about.
 */
export function revealInBounds(el: Element) {
  const document = el.ownerDocument
  el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  const bounds = visibleBounds(el), r = el.getBoundingClientRect()
  const shift = r.top < bounds.top ? r.top - bounds.top - 8 : r.bottom > bounds.bottom ? r.bottom - bounds.bottom + 8 : 0
  if (!shift || r.height > bounds.height) return
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    if (scrollsY(getComputedStyle(node)) && node.scrollHeight > node.clientHeight) { node.scrollTop += shift; return }
  }
}
