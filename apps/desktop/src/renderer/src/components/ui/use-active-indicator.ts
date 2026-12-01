import { useLayoutEffect, type DependencyList, type RefObject } from 'react'

/** An item's box inside a (possibly scrolled) container, in the container's content coordinates. */
export function boxWithin(item: DOMRect, container: DOMRect, scroll: { left: number; top: number }, border: { left: number; top: number }) {
  return {
    x: item.left - container.left - border.left + scroll.left,
    y: item.top - container.top - border.top + scroll.top,
    width: item.width,
    height: item.height
  }
}

/**
 * A highlight that slides to the container's active item (sidebar, tabs, settings sections).
 * Writes the item's box as --indicator-x / -y / -w / -h on the container, sets
 * data-indicator="on" while an item is shown, and data-indicator-ready a frame after the
 * first placement so the highlight appears in place and only later moves. Resizes of the
 * container or the item move it along; `deps` lists whatever changes the active item.
 */
export function useActiveIndicator(container: RefObject<HTMLElement | null>, selector: string, deps: DependencyList) {
  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    const place = () => {
      const item = root.querySelector<HTMLElement>(selector)
      if (!item || !item.getClientRects().length) { root.dataset.indicator = 'off'; return }
      const box = boxWithin(item.getBoundingClientRect(), root.getBoundingClientRect(),
        { left: root.scrollLeft, top: root.scrollTop }, { left: root.clientLeft, top: root.clientTop })
      root.style.setProperty('--indicator-x', `${box.x}px`)
      root.style.setProperty('--indicator-y', `${box.y}px`)
      root.style.setProperty('--indicator-w', `${box.width}px`)
      root.style.setProperty('--indicator-h', `${box.height}px`)
      root.dataset.indicator = 'on'
    }
    place()
    const frame = root.dataset.indicatorReady ? 0 : requestAnimationFrame(() => { root.dataset.indicatorReady = 'true' })
    const observer = new ResizeObserver(place)
    observer.observe(root)
    const item = root.querySelector(selector)
    if (item) observer.observe(item)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, deps)
}
