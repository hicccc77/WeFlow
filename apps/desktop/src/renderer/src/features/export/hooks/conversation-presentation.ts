export type ConversationListActivation = { ticket: number; action: number; startedAt: number; registered: Promise<boolean> }

let action = 0
export function startConversationListActivation(ticket: number | undefined,
  begin: ((ticket: number, action: number) => Promise<boolean>) | undefined): ConversationListActivation | undefined {
  if (ticket === undefined || !begin) return undefined
  const startedAt = performance.now()
  const sequence = ++action
  try {
    return { ticket, action: sequence, startedAt, registered: begin(ticket, sequence).catch(() => false) }
  } catch { return undefined }
}

/** Schedule a sample only when a data row and its existing action are actually visible. */
export function observeConversationListPaint(root: HTMLElement, presented: () => void): () => void {
  const document = root.ownerDocument
  const view = document.defaultView
  if (!view) return () => undefined
  let frame = 0
  const schedule = () => {
    view.cancelAnimationFrame(frame)
    frame = view.requestAnimationFrame(() => {
      frame = view.requestAnimationFrame(() => {
        if (document.visibilityState !== 'visible' || !root.isConnected || root.closest('[hidden], [inert], [aria-hidden="true"]')) return
        const area = root.getBoundingClientRect()
        const actions = root.querySelectorAll<HTMLElement>(
          '[data-conversation-presentation-row] .is-action button:not(:disabled), [data-conversation-presentation-row] .is-check input:not(:disabled)')
        for (const button of actions) {
          if (button.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') ||
            !button.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
          const rect = button.getBoundingClientRect()
          const left = Math.max(0, area.left, rect.left)
          const right = Math.min(view.innerWidth, area.right, rect.right)
          const top = Math.max(0, area.top, rect.top)
          const bottom = Math.min(view.innerHeight, area.bottom, rect.bottom)
          if (left < right && top < bottom && button.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))) {
            presented()
            return
          }
        }
      })
    })
  }
  view.addEventListener('focus', schedule)
  document.addEventListener('visibilitychange', schedule)
  schedule()
  return () => {
    view.cancelAnimationFrame(frame)
    view.removeEventListener('focus', schedule)
    document.removeEventListener('visibilitychange', schedule)
  }
}
