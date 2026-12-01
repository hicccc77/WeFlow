import { useLayoutEffect, useState, type KeyboardEvent, type RefObject } from 'react'
import { searchListKeyTarget } from '../../../search-list-window'

type ListWindow = {
  scrollToIndex(index: number, options: { align: 'auto' }): void
  getVirtualItems(): Array<{ index: number }>
}

/** Retain normal Tab order across unmounted rows, plus direct row navigation. */
export function useSearchListNavigation(host: RefObject<HTMLElement | null>, window: ListWindow, count: number, scope: string) {
  const [pending, setPending] = useState<{ index: number; last: boolean; scope: string } | null>(null)
  useLayoutEffect(() => {
    if (!pending) return
    if (pending.scope !== scope) { setPending(null); return }
    const row = host.current?.querySelector<HTMLElement>(`[data-index="${pending.index}"]`)
    if (!row) return // Scrolling mounts the target before the next layout effect.
    const controls = row.querySelectorAll<HTMLElement>('button:not(:disabled)')
    const target = pending.last && controls.length ? controls[controls.length - 1] : row
    target.focus({ preventScroll: true })
    setPending(null)
  })
  return (event: KeyboardEvent<HTMLElement>) => {
    const ElementType = event.currentTarget.ownerDocument.defaultView?.HTMLElement
    if (event.altKey || event.ctrlKey || event.metaKey || !ElementType || !(event.target instanceof ElementType)) return
    const row = event.target.closest<HTMLElement>('[data-index]')
    if (!row || !host.current?.contains(row)) return
    const target = searchListKeyTarget(event.key, Number(row.dataset.index), count, event.shiftKey)
    if (target === undefined) return
    if (event.key === 'Tab') {
      const controls = row.querySelectorAll<HTMLElement>('button:not(:disabled)')
      const edge = event.shiftKey || !controls.length ? row : controls[controls.length - 1]
      if (event.target !== edge || window.getVirtualItems().some(item => item.index === target)) return
    }
    event.preventDefault()
    window.scrollToIndex(target, { align: 'auto' })
    setPending({ index: target, last: event.key === 'Tab' && event.shiftKey, scope })
  }
}
