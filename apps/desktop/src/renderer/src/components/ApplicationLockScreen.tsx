import { ErrorLogExport } from './ErrorLogExport'
import { MotionParagraph, Presence } from './ui/motion'
import { useRef, useState } from 'react'
import { KeyRound, RefreshCw, ShieldCheck } from 'lucide-react'
import type { ApplicationLockReset, ApplicationLockStatus } from '../../../shared/bridge'
import { applicationLockErrorMessage, applicationLockFourState } from '../app-lock'
import { PasswordUnlockForm } from './application-lock/PasswordUnlockForm'
import { ResetApplicationLockDialog } from './application-lock/ResetApplicationLockDialog'
import './workflow-panels.css'
import './application-lock-screen.css'

type ApplicationLockScreenProps = {
  status?: ApplicationLockStatus
  loading: boolean
  error?: unknown
  /** Windows Hello. */
  onUnlock(): Promise<void>
  onUnlockPassword(password: string): Promise<void>
  /** Absent where a reset is not offered (update maintenance). */
  onReset?(): Promise<ApplicationLockReset>
  onResetComplete?(): void
  onRetry(): void
}

export function ApplicationLockScreen({ status, loading, error, onUnlock, onUnlockPassword, onReset, onResetComplete, onRetry }: ApplicationLockScreenProps) {
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState('')
  const [resetting, setResetting] = useState(false)
  const inFlight = useRef(false)
  const state = applicationLockFourState(status)
  const statusError = status?.errorCode ? applicationLockErrorMessage(new Error(status.errorCode)) : ''
  const lockedStatus = status?.locked === true ? status : undefined
  const locked = lockedStatus !== undefined
  const hello = lockedStatus?.helloConfigured === true
  const password = lockedStatus?.passwordConfigured === true

  const unlockWithHello = async () => {
    if (inFlight.current || unlocking || loading || !status?.usable) return
    inFlight.current = true
    setUnlocking(true)
    setUnlockError('')
    try {
      await onUnlock()
    } catch (failure) {
      setUnlockError(applicationLockErrorMessage(failure))
    } finally {
      inFlight.current = false
      setUnlocking(false)
    }
  }

  const unlockWithPassword = async (value: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setUnlockError('')
    try {
      await onUnlockPassword(value)
    } finally {
      inFlight.current = false
    }
  }

  const shownError = unlockError || (error ? applicationLockErrorMessage(error) : statusError)
  return (
    <section className="application-lock-screen workflow-panel" aria-label="WeFlow-Lite 应用锁" aria-busy={loading || unlocking}>
      <div className="application-lock-card">
        <span className="application-lock-brand">WeFlow-Lite</span>
        <span className="application-lock-icon"><ShieldCheck size={32} /></span>
        <h1>{locked ? 'WeFlow-Lite 已锁定' : '正在检查应用锁'}</h1>
        <p className="application-lock-summary">{locked ? state.summary : '正在读取本机保护状态；读取失败时可重新检查。'}</p>
        <Presence>{shownError && <MotionParagraph className="application-lock-error" role="alert">{shownError} <ErrorLogExport /></MotionParagraph>}</Presence>
        <div className="application-lock-actions">
          {hello && lockedStatus && (
            <button className={password ? 'application-lock-secondary' : 'application-lock-primary'} type="button"
              onClick={() => { void unlockWithHello() }} disabled={loading || unlocking || !lockedStatus.usable}>
              <KeyRound size={17} />{unlocking ? '等待 Windows Hello' : '使用 Windows Hello 解锁'}
            </button>
          )}
          {hello && password && <span className="application-lock-divider">或输入密码</span>}
          {password && lockedStatus && <PasswordUnlockForm status={lockedStatus} disabled={loading || unlocking} primary={!hello} onSubmit={unlockWithPassword} />}
          {(!status || Boolean(error) || !status.usable) && (
            <button className="application-lock-secondary" type="button" onClick={onRetry} disabled={loading}>
              <RefreshCw size={16} />{loading ? '检查中' : '重新检查'}
            </button>
          )}
        </div>
        {unlocking && <p role="status">请在 Windows 验证窗口中完成身份确认。</p>}
        {locked && onReset && (
          <button className="application-lock-link" type="button" onClick={() => setResetting(true)}>
            {password ? '忘记密码？' : '无法完成验证？'}
          </button>
        )}
      </div>
      {resetting && onReset && (
        <ResetApplicationLockDialog onReset={onReset} onClose={() => setResetting(false)}
          onDone={() => { setResetting(false); onResetComplete?.() }} />
      )}
    </section>
  )
}
