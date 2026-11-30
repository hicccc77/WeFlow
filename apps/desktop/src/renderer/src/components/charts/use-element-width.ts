import { useLayoutEffect, useState, type RefCallback } from 'react'

/**
 * The content width in px of the element given the returned ref, measured before paint and
 * kept current with a ResizeObserver; `fallback` until the element mounts.
 */
export function useElementWidth(fallback: number): [RefCallback<HTMLElement>, number] {
  const [element, setElement] = useState<HTMLElement | null>(null)
  const [width, setWidth] = useState(fallback)
  useLayoutEffect(() => {
    if (!element) return
    const update = (next: number) => { if (next > 0) setWidth(next) }
    update(element.getBoundingClientRect().width)
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => update(entries[0]?.contentRect.width ?? 0))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])
  return [setElement, width]
}
