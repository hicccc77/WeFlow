import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { OnboardingWizard } from '@/components/OnboardingWizard'
import { ApplicationLockScreen } from '@/components/ApplicationLockScreen'
import { AppShell } from '@/app/AppShell'
import { shouldShowApplicationLock, cachedApplicationLockEnabled, rememberApplicationLockEnabled } from './app-lock'
import { hasCompletedOnboarding, loadOnboardingState, saveOnboardingState } from './onboarding'
import { ConfirmHost } from '@/components/ui/confirm/ConfirmHost'
import { FirstLaunchNoticeDialog } from '@/components/FirstLaunchNoticeDialog'
import { ModalWindowControls } from '@/components/window/ModalWindowControls'
import { AppTitleBar } from '@/app/AppTitleBar'
import { FIRST_LAUNCH_NOTICE_MIN_READ_MS, type FirstLaunchNoticeStatus } from '../../shared/first-launch-notice'
import { useStartupReady } from './use-startup-ready'
import { isLiteRuntimeFileFailure, isNativeReference } from '../../../../../contracts/security/lite-startup'

const fileFailureText = {
  LITE_RUNTIME_FILE_MISSING: '找不到所需的运行组件。请核对发行包是否完整，以及安全软件是否隔离了文件。',
  LITE_RUNTIME_FILE_ACCESS_BLOCKED: 'Windows 拒绝了运行组件的文件访问。请在安全软件和 Windows 的事件记录中核对拦截详情。'
}

export function App() {
  if (!window.weflowLite?.system) throw Error('APP_BRIDGE_UNAVAILABLE')
  const queryClient = useQueryClient()
  const status = useQuery({
    queryKey: ['backend-status'],
    queryFn: () => window.weflowLite.system.getBackendStatus(),
    // Poll quickly only while the Engine is still coming up; a ready backend
    // needs a slow liveness check, not a refetch every few seconds.
    refetchInterval: 30_000
  })
  const applicationLock = useQuery({
    queryKey: ['application-lock-status'],
    queryFn: () => window.weflowLite.security.getApplicationLockStatus(),
    enabled: status.data?.state === 'ready',
    retry: false,
    staleTime: 1_000
  })
  const [onboardingComplete, setOnboardingComplete] = useState(() => hasCompletedOnboarding())
  const [noticeStatus, setNoticeStatus] = useState<FirstLaunchNoticeStatus | null>(null)
  const [reconnecting, setReconnecting] = useState(false)
  useEffect(() => {
    let active = true
    const loadNoticeStatus = async () => {
      try {
        const readStatus = window.weflowLite.system.getFirstLaunchNoticeStatus
        if (!readStatus) {
          if (active) setNoticeStatus({ accepted: false, remainingMs: FIRST_LAUNCH_NOTICE_MIN_READ_MS, minReadMs: FIRST_LAUNCH_NOTICE_MIN_READ_MS })
          return
        }
        const next = await readStatus()
        if (active) setNoticeStatus(next)
      } catch {
        if (active) setNoticeStatus({ accepted: false, remainingMs: FIRST_LAUNCH_NOTICE_MIN_READ_MS, minReadMs: FIRST_LAUNCH_NOTICE_MIN_READ_MS })
      }
    }
    void loadNoticeStatus()
    return () => { active = false }
  }, [])
  // The selected screen and its deferred page paint before the native handoff starts.
  useStartupReady(!status.isPending)
  const unlockApplication = async () => {
    await window.weflowLite.security.unlockApplication()
    await Promise.all([applicationLock.refetch(), status.refetch()])
  }
  // A failed attempt changes the wait shown on the lock screen, so the status is re-read either way.
  const unlockApplicationWithPassword = async (password: string) => {
    try {
      await window.weflowLite.security.unlockApplication(password)
    } finally {
      await Promise.all([applicationLock.refetch(), status.refetch()])
    }
  }
  const resetApplicationLock = () => window.weflowLite.security.resetApplicationLock()
  // The accounts are gone with the keys: start over at adding a data source (cancellable).
  const finishApplicationLockReset = () => {
    void queryClient.invalidateQueries()
    saveOnboardingState({ ...loadOnboardingState(), completed: false, step: 'data-source' })
    setReconnecting(true)
    setOnboardingComplete(false)
  }
  // The lock is opt-in: only users with it enabled (live, or persisted from a
  // previous session) wait on the status query — everyone else enters the app
  // even while the query is pending or failing.
  const lastKnownLockEnabled = applicationLock.data?.enabled
    ?? (applicationLock.error ? cachedApplicationLockEnabled() : undefined)
  useEffect(() => {
    if (applicationLock.data) {
      rememberApplicationLockEnabled(applicationLock.data.enabled === true)
    }
  }, [applicationLock.data])
  const gated = shouldShowApplicationLock(applicationLock.data)
    || (lastKnownLockEnabled === true && (applicationLock.isPending || applicationLock.error !== null))
  // The workspace shares the title bar's surface; setup and gate screens fill the window below it.
  const nativeReference = isNativeReference(status.data?.errorCode) ? status.data.errorCode : undefined
  const fileFailure = isLiteRuntimeFileFailure(status.data?.errorCode) ? status.data.errorCode : undefined
  const workspace = !nativeReference && !fileFailure && !gated && onboardingComplete
  return (
    <main className="app-window" data-surface={workspace ? 'workspace' : 'screen'}>
      {!workspace && <AppTitleBar workspace={false} />}
      <div className="app-window-body">
         {nativeReference ? (
          <section className="setup-screen" role="status">
            <div className="workflow-panel">
              <h1>数据服务不可用</h1>
              <p>参考号</p>
              <p>{nativeReference}</p>
            </div>
          </section>
        ) : fileFailure ? (
          <section className="setup-screen" role="status">
            <div className="workflow-panel">
              <h1>运行环境初始化失败</h1>
              <p>{fileFailureText[fileFailure]}</p>
              <p>{fileFailure}</p>
            </div>
          </section>
        ) : gated ? (
          <ApplicationLockScreen
            status={applicationLock.data}
            loading={applicationLock.isFetching}
            error={applicationLock.error}
            onUnlock={unlockApplication}
            onUnlockPassword={unlockApplicationWithPassword}
            onReset={resetApplicationLock}
            onResetComplete={finishApplicationLockReset}
            onRetry={() => { void applicationLock.refetch() }}
          />
        ) : onboardingComplete ? (
          <AppShell
            onOpenOnboarding={() => {
              saveOnboardingState({ ...loadOnboardingState(), completed: false, step: 'data-source' })
              setReconnecting(true)
              setOnboardingComplete(false)
            }}
          />
        ) : (
          <OnboardingWizard status={status.data} loading={status.isFetching} onCancel={reconnecting ? () => {
            saveOnboardingState({ ...loadOnboardingState(), completed: true })
            queryClient.removeQueries({ queryKey: ['accounts'], exact: true })
            setOnboardingComplete(true)
            setReconnecting(false)
          } : undefined} onComplete={() => {
            queryClient.removeQueries({ queryKey: ['accounts'], exact: true })
            setOnboardingComplete(true)
            setReconnecting(false)
          }} />
        )}
      </div>
      <ModalWindowControls bridge={window.weflowLite.windowChrome} />
      <FirstLaunchNoticeDialog
        open={noticeStatus !== null && !noticeStatus.accepted}
        remainingMs={noticeStatus?.remainingMs ?? FIRST_LAUNCH_NOTICE_MIN_READ_MS}
        onAccept={async () => {
          const acceptNotice = window.weflowLite.system.acceptFirstLaunchNotice
          if (!acceptNotice) return
          const next = await acceptNotice()
          setNoticeStatus(next)
        }}
        onDecline={() => {
          void window.weflowLite.windowChrome?.control('close').catch(() => undefined)
        }}
      />
      <ConfirmHost />
    </main>
  )
}
