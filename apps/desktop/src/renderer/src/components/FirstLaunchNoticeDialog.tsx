import { useEffect, useId, useState, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { FIRST_LAUNCH_NOTICE_COPY, FIRST_LAUNCH_NOTICE_MIN_READ_MS } from '../../../shared/first-launch-notice'
import { MotionDialog, Presence } from './ui/motion'
import './ui/overlay/overlay.css'
import './first-launch-notice-dialog.css'

type Props = {
  open: boolean
  remainingMs: number
  onAccept(): Promise<void>
  onDecline(): void
}

/**
 * Forced first-launch modal <dialog> in the top layer: sits above the rest of the app
 * (making it inert), integrates with ModalWindowControls via document.body, and enforces
 * a minimum reading countdown backed by the main process.
 */
export function FirstLaunchNoticeDialog({ open, remainingMs, onAccept, onDecline }: Props) {
  return (
    <Presence>
      {open && (
        <FirstLaunchNoticeBody
          key="first-launch-notice"
          remainingMs={remainingMs}
          onAccept={onAccept}
          onDecline={onDecline}
        />
      )}
    </Presence>
  )
}

function FirstLaunchNoticeBody({
  remainingMs: serverRemainingMs,
  onAccept,
  onDecline
}: Omit<Props, 'open'>) {
  const titleId = useId()
  const bodyId = useId()
  const [countdownMs, setCountdownMs] = useState(() =>
    Math.max(0, Number.isFinite(serverRemainingMs) ? serverRemainingMs : FIRST_LAUNCH_NOTICE_MIN_READ_MS)
  )
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    setCountdownMs(Math.max(0, Number.isFinite(serverRemainingMs) ? serverRemainingMs : FIRST_LAUNCH_NOTICE_MIN_READ_MS))
  }, [serverRemainingMs])

  useEffect(() => {
    if (countdownMs <= 0) return
    const startedAt = performance.now()
    const initial = countdownMs
    const timer = setInterval(() => {
      const elapsed = performance.now() - startedAt
      const next = Math.max(0, Math.ceil(initial - elapsed))
      setCountdownMs(next)
      if (next <= 0) clearInterval(timer)
    }, 200)
    return () => clearInterval(timer)
  }, [serverRemainingMs])

  const remainingSeconds = Math.ceil(countdownMs / 1000)
  const canAccept = remainingSeconds <= 0 && !submitting

  const handleAccept = async () => {
    if (!canAccept) return
    setSubmitting(true)
    try {
      await onAccept()
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <MotionDialog
      managed
      className="first-launch-notice-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event: SyntheticEvent<HTMLDialogElement>) => {
        // Forced notice: Escape cannot dismiss it without explicit acceptance.
        event.preventDefault()
      }}
    >
      <span className="first-launch-notice-eyebrow">{FIRST_LAUNCH_NOTICE_COPY.eyebrow}</span>
      <h2 id={titleId}>{FIRST_LAUNCH_NOTICE_COPY.title}</h2>
      <div id={bodyId} className="first-launch-notice-body" tabIndex={0}>
        {FIRST_LAUNCH_NOTICE_COPY.sections.map(section => (
          <section key={section.heading} className="first-launch-notice-section">
            <h3>{section.heading}</h3>
            {section.paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </section>
        ))}
      </div>
      <footer>
        <button type="button" onClick={onDecline}>{FIRST_LAUNCH_NOTICE_COPY.declineLabel}</button>
        <button
          type="button"
          className="is-confirm"
          disabled={!canAccept}
          onClick={() => { void handleAccept() }}
        >
          {remainingSeconds > 0
            ? `${FIRST_LAUNCH_NOTICE_COPY.confirmLabel} (${remainingSeconds}s)`
            : FIRST_LAUNCH_NOTICE_COPY.confirmLabel}
        </button>
      </footer>
    </MotionDialog>,
    document.body
  )
}
