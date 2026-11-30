import { useEffect, useState, type RefObject } from 'react'

/**
 * The chapter at the top of the scrolling area: the first, in order, of
 * those crossing its upper third (IntersectionObserver), or the last one once
 * the area is scrolled to the end and a short final chapter cannot rise further.
 */
export function useActiveChapter(container: RefObject<HTMLElement | null>, ids: readonly string[]) {
  const [active, setActive] = useState(ids[0] ?? '')
  const key = ids.join('\n')
  useEffect(() => {
    const root = container.current
    const order = key ? key.split('\n') : []
    const Observer = root?.ownerDocument.defaultView?.IntersectionObserver
    if (!root || !Observer || !order.length) return
    const visible = new Set<string>()
    const pick = () => {
      if (root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2) return setActive(order[order.length - 1])
      const first = order.find(id => visible.has(id))
      if (first) setActive(first)
    }
    const observer = new Observer(entries => {
      for (const entry of entries) {
        const id = (entry.target as HTMLElement).dataset.reportChapter
        if (!id) continue
        if (entry.isIntersecting) visible.add(id)
        else visible.delete(id)
      }
      pick()
    }, { root, rootMargin: '0px 0px -66% 0px', threshold: 0 })
    for (const element of root.querySelectorAll<HTMLElement>('[data-report-chapter]')) observer.observe(element)
    root.addEventListener('scroll', pick, { passive: true })
    return () => {
      observer.disconnect()
      root.removeEventListener('scroll', pick)
    }
  }, [container, key])
  return [active, setActive] as const
}
