import { useLayoutEffect, useRef, type RefObject } from 'react'

/** Switch an existing view without remounting its inputs, scroll state or business hooks. */
export function useViewMotion(ref: RefObject<HTMLElement | null>, revision: unknown) {
  const previous = useRef(revision)
  useLayoutEffect(() => {
    const changed = previous.current !== revision
    previous.current = revision
    const element = ref.current, view = element?.ownerDocument.defaultView
    if (!changed || !element || !view || element.closest('[hidden]') || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const animation = element.animate([{ opacity: .35, translate: '0 4px' }, { opacity: 1, translate: '0 0' }],
      { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' })
    return () => animation.cancel()
  }, [ref, revision])
}

/** Animate visible virtual rows only when their data order changes. Scrolling never replays entry. */
export function useVirtualReorderMotion(ref: RefObject<HTMLElement | null>, scrollRef: RefObject<HTMLElement | null>, order: readonly string[], scope: string) {
  const previous = useRef<{ order: readonly string[]; scope: string; scrollTop: number; rects: Map<string, DOMRect> } | undefined>(undefined)
  const running = useRef<Animation[]>([])
  useLayoutEffect(() => {
    const root = ref.current, view = root?.ownerDocument.defaultView
    if (!root || !view) return
    const scrollTop = scrollRef.current?.scrollTop ?? 0, old = previous.current
    if (old && old.order === order && old.scope === scope && old.scrollTop === scrollTop && running.current.some(animation => animation.playState === 'running')) return
    const changed = old && old.order !== order && old.scope === scope && Math.abs(old.scrollTop - scrollTop) < 1
    if (changed || old && old.scrollTop !== scrollTop) { running.current.forEach(animation => animation.cancel()); running.current = [] }
    const rects = new Map<string, DOMRect>()
    for (const node of root.querySelectorAll<HTMLElement>('[data-ui-row-key]')) {
      const key = node.dataset.uiRowKey!, rect = node.getBoundingClientRect()
      rects.set(key, rect)
      if (!changed || view.matchMedia('(prefers-reduced-motion: reduce)').matches || root.closest('[hidden]')) continue
      const before = old.rects.get(key)
      const y = before ? before.top - rect.top : 0
      if (before && Math.abs(y) > 1 && Math.abs(y) < view.innerHeight) running.current.push(node.animate([{ translate: `0 ${y}px` }, { translate: '0 0' }], { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' }))
      else if (!before) running.current.push(node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180 }))
    }
    previous.current = { order, scope, scrollTop, rects }
  })
  useLayoutEffect(() => () => running.current.forEach(animation => animation.cancel()), [])
}

/** Animate an existing text/media box between its measured sizes, without duplicating its contents. */
export function useAutoHeight(ref: RefObject<HTMLElement | null>, revision: unknown) {
  const previous = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const element = ref.current, view = element?.ownerDocument.defaultView
    if (!element || !view) return
    const height = element.getBoundingClientRect().height, old = previous.current
    previous.current = height
    if (old === undefined || Math.abs(old - height) < 1 || view.matchMedia('(prefers-reduced-motion: reduce)').matches || element.closest('[hidden]')) return
    const animation = element.animate([{ height: `${old}px`, overflow: 'clip' }, { height: `${height}px`, overflow: 'clip' }],
      { duration: 220, easing: 'cubic-bezier(.22,1,.36,1)' })
    return () => animation.cancel()
  }, [ref, revision])
}

/** Only newly appended messages animate. Initial loads, prepended history and account/conversation changes do not replay. */
export function useAppendMotion(ref: RefObject<HTMLElement | null>, ids: readonly string[], scope: string, enabled: boolean) {
  const previous = useRef<{ scope: string; ids: readonly string[] } | undefined>(undefined)
  useLayoutEffect(() => {
    const old = previous.current
    previous.current = { scope, ids }
    const element = ref.current, view = element?.ownerDocument.defaultView
    if (!enabled || !element || !view || !old || old.scope !== scope || !old.ids.length || !ids.length || element.closest('[hidden]')
      || view.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const oldLast = ids.indexOf(old.ids[old.ids.length - 1])
    if (oldLast < 0 || oldLast === ids.length - 1) return
    const added = new Set(ids.slice(Math.max(oldLast + 1, ids.length - 5)))
    for (const row of element.querySelectorAll<HTMLElement>('[data-message-id]')) {
      if (added.has(row.dataset.messageId ?? '')) row.animate([{ opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0' }],
        { duration: 200, easing: 'cubic-bezier(.22,1,.36,1)' })
    }
  }, [ref, ids, scope, enabled])
}
