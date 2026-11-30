/**
 * Open modal dialogs in the order they were shown; the last one is on top. Survivors keep
 * their place and newly opened ones join the end, in document order.
 */
export function nextModalStack<T>(previous: readonly T[], open: readonly T[]): T[] {
  const next = previous.filter(item => open.includes(item))
  for (const item of open) if (!next.includes(item)) next.push(item)
  return next
}

/** Longest wait for a dialog's entrance before the buttons move in anyway. */
export const MODAL_SETTLE_LIMIT_MS = 400

/**
 * Follows the top modal <dialog> of `doc`. Its entrance runs first: while a dialog is
 * transformed it is the containing block of its fixed children, which would put the
 * buttons in its corner instead of the window's.
 */
export function watchTopModal(doc: Document, onTop: (dialog: HTMLDialogElement | null) => void): () => void {
  let stack: HTMLDialogElement[] = []
  let top: HTMLDialogElement | null = null
  let disposed = false
  const update = () => {
    const open = Array.from(doc.querySelectorAll('dialog')).filter(dialog => dialog.open && dialog.matches(':modal'))
    stack = nextModalStack(stack, open)
    const next = stack.at(-1) ?? null
    if (next === top) return
    top = next
    if (!next) { onTop(null); return }
    const entrance = Promise.all(next.getAnimations().map(animation => animation.finished.catch(() => undefined)))
    const limit = new Promise(resolve => setTimeout(resolve, MODAL_SETTLE_LIMIT_MS))
    void Promise.race([entrance, limit]).then(() => { if (!disposed && top === next) onTop(next) })
  }
  const observer = new MutationObserver(update)
  // Dialogs are portalled into <body>; showModal() and close() flip the open attribute.
  observer.observe(doc.body, { childList: true })
  observer.observe(doc.documentElement, { subtree: true, attributes: true, attributeFilter: ['open'] })
  update()
  return () => { disposed = true; observer.disconnect() }
}
