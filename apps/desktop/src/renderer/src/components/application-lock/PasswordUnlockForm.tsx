import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { LockOpen } from 'lucide-react'
import type { ApplicationLockStatus } from '../../../../shared/bridge'
import { applicationLockErrorMessage } from '../../app-lock'
import { applicationLockAttemptsHint, formatApplicationLockWait } from '../../app-lock-password'
import { useRetryCountdown } from './use-retry-countdown'

/**
 * Password entry on the lock screen. The value lives only in this component's
 * state and is cleared after every attempt; Enter submits.
 */
export function PasswordUnlockForm({ status, disabled, primary, onSubmit }: {
  status: ApplicationLockStatus
  disabled: boolean
  /** The password is the main way in (no Windows Hello button above it). */
  primary: boolean
  onSubmit(password: string): Promise<void>
}) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const wait = useRetryCountdown(status.passwordRetryAfterMs)
  const waiting = wait > 0

  useEffect(() => { if (primary && !disabled) input.current?.focus() }, [primary, disabled])
  useEffect(() => { if (!waiting) setError(current => current === applicationLockErrorMessage('APP_LOCK_PASSWORD_THROTTLED') ? '' : current) }, [waiting])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || disabled || waiting || !password) return
    setBusy(true)
    setError('')
    const attempt = password
    setPassword('')
    try {
      await onSubmit(attempt)
    } catch (failure) {
      setError(applicationLockErrorMessage(failure))
      window.setTimeout(() => input.current?.focus(), 0)
    } finally {
      setBusy(false)
    }
  }

  const hint = waiting ? '' : applicationLockAttemptsHint(status.passwordFailedAttempts)
  return <form className="application-lock-password" onSubmit={event => { void submit(event) }}>
    <label className="application-lock-field">
      <span>应用锁密码</span>
      <input ref={input} type="password" autoComplete="current-password" spellCheck={false} value={password}
        disabled={disabled || busy || waiting} aria-invalid={error ? true : undefined}
        aria-describedby={error || waiting || hint ? errorId : undefined}
        onChange={event => setPassword(event.target.value)} />
    </label>
    {(error || waiting || hint) && <p id={errorId} className="application-lock-field-note" data-tone={error || waiting ? 'danger' : undefined} role={error ? 'alert' : undefined}>
      {waiting ? `尝试次数过多，请在 ${formatApplicationLockWait(wait)} 后再试。` : error}{hint && ` ${hint}`}
    </p>}
    <button className={primary ? 'application-lock-primary' : 'application-lock-secondary'} type="submit" disabled={disabled || busy || waiting || !password}>
      <LockOpen size={16} />{busy ? '正在验证' : '解锁'}
    </button>
  </form>
}
