import { ErrorLogExport } from '../components/ErrorLogExport'
import { X } from 'lucide-react'
import { useWorkspace } from './workspace-context'

/** Switch progress, unconfirmed switch and registry read failures, above every page. */
export function AccountNotices() {
  const {
    switchingAccount, accountSwitchNotice, accountSelectionUnconfirmed, accountQuery,
    selectAccount, dismissAccountSwitchNotice, onOpenOnboarding
  } = useWorkspace()
  return <>
    {(switchingAccount || accountSwitchNotice) && <section className="account-switch-notice" role={accountSelectionUnconfirmed ? 'alert' : 'status'} aria-live="polite">
      <span>{switchingAccount ? '正在连接账号并确认状态…' : accountSwitchNotice}</span>
      {!switchingAccount && accountSelectionUnconfirmed && <button type="button" onClick={() => void selectAccount()}>刷新账号状态</button>}
      {!switchingAccount && onOpenOnboarding && <button type="button" onClick={onOpenOnboarding}>重新连接数据</button>}
      {!switchingAccount && !accountSelectionUnconfirmed && <button type="button" aria-label="关闭账号提示" onClick={dismissAccountSwitchNotice}><X size={14} /></button>}
    </section>}
    {!switchingAccount && !accountSelectionUnconfirmed && accountQuery.isError && <section className="account-switch-notice" role="alert">
      <span>暂时无法读取账号，后台可能仍在连接。请稍后重试。</span>
      <button type="button" disabled={accountQuery.isFetching} onClick={() => { void accountQuery.refetch() }}>{accountQuery.isFetching ? '读取中…' : '重新读取账号'}</button>
      <ErrorLogExport error={accountQuery.error} /></section>}
  </>
}
