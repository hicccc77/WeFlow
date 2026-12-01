/**
 * In-app confirmation in place of window.confirm: callers `await confirmAction(...)` and
 * the one mounted ConfirmHost shows the dialog. Requests queue; each resolves exactly once.
 */
import { focusedPopupWindow } from '../../window/popup-windows.ts'

export type ConfirmTone = 'default' | 'danger'

export type ConfirmOptions = {
  /** A short label above the title, e.g. 高级功能 · 未开通. */
  eyebrow?: string
  title: string
  /** Body text; line breaks are kept. */
  message: string
  /** Default 确定. */
  confirmLabel?: string
  /** Default 取消. */
  cancelLabel?: string
  /** `danger` paints the confirm button red and starts focus on 取消. */
  tone?: ConfirmTone
}

/** `view`: the separate window it was asked from, which shows it; null for the main window. */
export type ConfirmRequest = ConfirmOptions & { id: number; view: Window | null }

type Pending = { request: ConfirmRequest; resolve(result: boolean): void }

let pending: readonly Pending[] = []
let hosts = 0
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => { for (const listener of listeners) listener() }

/** Resolves true only when the user confirms. With no host mounted nobody could answer, so it refuses. */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (hosts === 0) return Promise.resolve(false)
  return new Promise(resolve => {
    pending = [...pending, { request: { ...options, id: nextId++, view: focusedPopupWindow() }, resolve }]
    emit()
  })
}

/** The request on screen: the oldest unanswered one. */
export function currentConfirm(): ConfirmRequest | null {
  return pending[0]?.request ?? null
}

export function settleConfirm(id: number, result: boolean) {
  const entry = pending.find(item => item.request.id === id)
  if (!entry) return
  pending = pending.filter(item => item !== entry)
  entry.resolve(result)
  emit()
}

export function subscribeConfirm(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Called by ConfirmHost while mounted; when the last host leaves, open requests are refused. */
export function registerConfirmHost() {
  hosts += 1
  return () => {
    hosts -= 1
    if (hosts > 0) return
    const open = pending
    pending = []
    for (const entry of open) entry.resolve(false)
    emit()
  }
}
