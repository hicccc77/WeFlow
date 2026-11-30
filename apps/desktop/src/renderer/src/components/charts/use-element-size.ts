import { useLayoutEffect, useState } from 'react'

export type ElementSize = { width: number; height: number }

/**
 * The size in px of `element`, rounded down to whole `step`s, measured before the first
 * paint and kept current with a ResizeObserver. Later changes apply once the size has held
 * still for `settleMs`, so dragging a window edge does not redo costly layouts every frame.
 * Null until the element has an area.
 */
export function useElementSize(element: HTMLElement | null, step = 1, settleMs = 0): ElementSize | null {
  const [size, setSize] = useState<ElementSize | null>(null)
  useLayoutEffect(() => {
    if (!element) return
    const apply = (width: number, height: number) => {
      const next = width >= step && height >= step ? { width: Math.floor(width / step) * step, height: Math.floor(height / step) * step } : null
      setSize(current => current && next && current.width === next.width && current.height === next.height ? current : next)
    }
    const rect = element.getBoundingClientRect()
    apply(rect.width, rect.height)
    if (typeof ResizeObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new ResizeObserver(entries => {
      const box = entries[0]?.contentRect
      if (!box) return
      clearTimeout(timer)
      timer = setTimeout(() => apply(box.width, box.height), settleMs)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [element, step, settleMs])
  return size
}
