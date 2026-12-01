import { MotionDialog, Presence } from '../motion'
import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { currentConfirm, registerConfirmHost, settleConfirm, subscribeConfirm, type ConfirmRequest } from './confirm-store'
import '../overlay/overlay.css'
import './confirm.css'

/** Mount once per window: shows the oldest pending confirmAction() request. */
export function ConfirmHost() {
  const request = useSyncExternalStore(subscribeConfirm, currentConfirm)
  useEffect(() => registerConfirmHost(), [])
  return <Presence>{request && <ConfirmDialog key={request.id} request={request} />}</Presence>
}

/**
 * A modal <dialog> in the top layer, so it also sits above another open dialog. Escape
 * and 取消 answer false. A dangerous action starts focus on 取消, any other on the confirm.
 */
function ConfirmDialog({ request }: { request: ConfirmRequest }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const titleId = useId(), messageId = useId()
  const danger = request.tone === 'danger'
  // React's autoFocus runs before showModal(); mark the dialog's autofocus delegate instead.
  // Layout cleanup runs before the portal detaches, so close() returns focus to the opener.
  useLayoutEffect(() => {
    const element = dialog.current
    ;(danger ? cancel : confirm).current?.setAttribute('autofocus', '')
    element?.showModal()
    return () => { if (element?.open) element.close() }
  }, [danger])
  // Asked from a separate window: it shows there, and closing that window answers 取消.
  const { view, id } = request
  useEffect(() => {
    if (!view) return
    const gone = () => settleConfirm(id, false)
    if (view.closed) { gone(); return }
    view.focus()
    view.addEventListener('pagehide', gone)
    return () => view.removeEventListener('pagehide', gone)
  }, [view, id])
  const answer = (result: boolean) => settleConfirm(request.id, result)
  if (view?.closed) return null
  return createPortal(<MotionDialog ref={dialog} className="ui-confirm" role="alertdialog" aria-labelledby={titleId} aria-describedby={messageId}
    data-tone={danger ? 'danger' : undefined} onCancel={(event: SyntheticEvent<HTMLDialogElement>) => { event.preventDefault(); answer(false) }}>
    {request.eyebrow && <span className="ui-confirm-eyebrow">{request.eyebrow}</span>}
    <h2 id={titleId}>{request.title}</h2>
    <p id={messageId}>{request.message}</p>
    <footer>
      <button ref={cancel} type="button" onClick={() => answer(false)}>{request.cancelLabel ?? '取消'}</button>
      <button ref={confirm} type="button" className="is-confirm" onClick={() => answer(true)}>{request.confirmLabel ?? '确定'}</button>
    </footer>
  </MotionDialog>, view?.document.body ?? document.body)
}
