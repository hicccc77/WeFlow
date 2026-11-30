/** Small delegated feedback, also installed in authorized portal documents. No DOM cloning. */
const installed = new WeakMap<Document, () => void>()
const lists = '.agent-wb-list, .st-list, .agent-checklist-chips, .agent-checklist-list, .pm-history-list, .pm-picker-accounts, .export-schedule-chips, .retained-list, .retention-results, .contact-verifications, .moments-active-filters, .agent-wb-members'
const excluded = '[inert], [hidden], [data-ui-motion="off"], .app-page[hidden]'
const virtual = '.conversation-canvas, .conversation-search-virtual, .chat-search-virtual-items, .message-canvas, .type-browse-grid'

export function installUiMotion(doc: Document): () => void {
  const previous = installed.get(doc)
  if (previous) return previous
  const view = doc.defaultView
  if (!view || !doc.body) return () => {}
  const reduced = view.matchMedia('(prefers-reduced-motion: reduce)')
  const pressed = new Map<HTMLElement, Animation>()
  const movement = new Map<HTMLElement, Animation>()
  let positions = new Map<Element, DOMRect>(), frame = 0, disposed = false
  const usable = (element: HTMLElement) => !element.closest(excluded) && element.getBoundingClientRect().height > 0
  const animate = (element: HTMLElement, frames: Keyframe[], duration: number) => {
    if (reduced.matches || typeof element.animate !== 'function') return null
    return element.animate(frames, { duration, easing: 'cubic-bezier(.22,1,.36,1)' })
  }
  const release = () => {
    for (const [element, animation] of pressed) {
      animation.cancel()
      if (element.isConnected && usable(element)) animate(element, [{ scale: '.98' }, { scale: '1' }], 160)
    }
    pressed.clear()
  }
  const press = (event: Event) => {
    if (event instanceof view.KeyboardEvent && (event.repeat || !['Enter', ' '].includes(event.key))) return
    if (event instanceof view.PointerEvent && event.button !== 0) return
    const target = event.target instanceof view.Element ? event.target.closest<HTMLElement>('button, [role="button"], summary') : null
    if (!target || target.matches(':disabled, [aria-disabled="true"]') || !usable(target) || reduced.matches) return
    pressed.get(target)?.cancel()
    const animation = target.animate([{ scale: '1' }, { scale: '.98' }], { duration: 120, fill: 'forwards', easing: 'ease-out' })
    pressed.set(target, animation)
  }
  const measure = (move: boolean) => {
    frame = 0
    if (disposed) return
    const next = new Map<Element, DOMRect>()
    for (const list of doc.querySelectorAll(lists)) {
      if (list.closest(`${excluded}, ${virtual}`)) continue
      for (const child of list.children) {
        if (!(child instanceof view.HTMLElement) || !usable(child) || child.hasAttribute('data-ui-animated')) continue
        movement.get(child)?.cancel(); movement.delete(child)
        const rect = child.getBoundingClientRect(), old = positions.get(child)
        next.set(child, rect)
        let animation: Animation | null = null
        if (move && old && Math.abs(old.width - rect.width) < 1) {
          const x = old.left - rect.left, y = old.top - rect.top
          if (Math.abs(x) + Math.abs(y) > 1 && Math.abs(y) < view.innerHeight) {
            // Independent translate leaves transforms owned by React and positioning untouched.
            animation = animate(child, [{ translate: `${x}px ${y}px` }, { translate: '0 0' }], 220)
          }
        } else if (move && !old) animation = animate(child, [{ opacity: 0, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], 180)
        if (animation) {
          movement.set(child, animation)
          const finished = () => { if (movement.get(child) === animation) movement.delete(child) }
          void animation.finished.then(finished, finished)
        }
      }
    }
    positions = next
  }
  const mutations = new view.MutationObserver(records => {
    const listChanged = records.some(record => record.type === 'childList' && ((record.target as Element).closest?.(lists)
      || [...record.addedNodes].some(node => node instanceof view.Element && (node.matches(lists) || node.querySelector(lists)))))
    for (const record of records) {
      if (record.type !== 'attributes' || !(record.target instanceof view.HTMLElement)) continue
      const tab = record.target
      if (record.attributeName === 'aria-selected' && tab.getAttribute('aria-selected') === 'true' && tab.matches('[role="tab"]')) {
        const panel = doc.getElementById(tab.getAttribute('aria-controls') ?? '')
        if (panel && usable(panel)) animate(panel, [{ opacity: .45, translate: '0 4px' }, { opacity: 1, translate: '0 0' }], 200)
      }
    }
    if (listChanged && !frame) frame = view.requestAnimationFrame(() => measure(true))
  })
  mutations.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-selected'] })
  const reset = () => { for (const animation of movement.values()) animation.cancel(); movement.clear(); positions.clear(); if (!frame) frame = view.requestAnimationFrame(() => measure(false)) }
  const preferenceChanged = () => { release(); reset() }
  doc.addEventListener('pointerdown', press, true)
  doc.addEventListener('keydown', press, true)
  doc.addEventListener('pointerup', release, true)
  doc.addEventListener('pointercancel', release, true)
  doc.addEventListener('keyup', release, true)
  doc.addEventListener('scroll', reset, true)
  view.addEventListener('blur', release)
  view.addEventListener('resize', reset)
  reduced.addEventListener('change', preferenceChanged)
  measure(false)
  const dispose = () => {
    if (disposed) return
    disposed = true; release(); reset(); mutations.disconnect(); if (frame) view.cancelAnimationFrame(frame)
    doc.removeEventListener('pointerdown', press, true); doc.removeEventListener('keydown', press, true)
    doc.removeEventListener('pointerup', release, true); doc.removeEventListener('pointercancel', release, true)
    doc.removeEventListener('keyup', release, true); doc.removeEventListener('scroll', reset, true)
    view.removeEventListener('blur', release); view.removeEventListener('resize', reset)
    reduced.removeEventListener('change', preferenceChanged); installed.delete(doc)
  }
  installed.set(doc, dispose)
  return dispose
}
