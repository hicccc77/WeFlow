import { useState } from 'react'
import type { ApplicationLockReset } from '../../../../shared/bridge'
import { applicationLockErrorMessage } from '../../app-lock'
import { ActionButton } from '../../features/settings/ui/ActionButton'
import { Checkbox } from '../../features/settings/ui/Checkbox'
import { SettingsDialog } from '../../features/settings/ui/SettingsDialog'
import { SettingsNotice } from '../../features/settings/ui/SettingsNotice'

/**
 * Forgotten password / Windows Hello no longer works. The only way past the
 * lock without verifying: everything the lock protected is deleted first.
 */
export function ResetApplicationLockDialog({ onReset, onDone, onClose }: {
  onReset(): Promise<ApplicationLockReset>
  /** Called once the user has seen the result; reloads the lock state. */
  onDone(): void
  onClose(): void
}) {
  const [understood, setUnderstood] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<ApplicationLockReset | null>(null)

  const reset = async () => {
    if (busy || !understood) return
    setBusy(true)
    setError('')
    try {
      const outcome = await onReset()
      if (outcome.remainingAccountIds.length === 0) onDone()
      else setResult(outcome)
    } catch (failure) {
      setError(applicationLockErrorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  if (result) {
    return <SettingsDialog title="应用锁已重置" onClose={onDone}
      footer={<ActionButton variant="primary" onClick={onDone}>完成</ActionButton>}>
      <SettingsNotice tone="warning">
        已删除保存的密钥并关闭应用锁，但有 {result.remainingAccountIds.length} 个账号没能从列表中移除。它们已经无法读取聊天记录，可以在“设置 › 账号与数据库”里手动移除。
      </SettingsNotice>
    </SettingsDialog>
  }

  return <SettingsDialog title="重置应用锁" locked={busy} onClose={onClose}
    description="忘记密码，或 Windows Hello 无法完成验证时使用。"
    footer={<>
      <ActionButton onClick={onClose} disabled={busy}>取消</ActionButton>
      <ActionButton variant="danger" busy={busy} disabled={!understood || busy} onClick={() => { void reset() }}>
        {busy ? '正在重置' : '重置应用锁'}
      </ActionButton>
    </>}>
    <div className="application-lock-reset">
      <p>重置会：</p>
      <ul>
        <li>从 WeFlow-Lite 移除所有已添加的微信账号；</li>
        <li>删除这台电脑上为 WeFlow-Lite 保存的数据库密钥和图片密钥；</li>
        <li>关闭应用锁，并清除密码和 Windows Hello 设置。</li>
      </ul>
      <p>微信里的聊天记录不受影响。重置后需要重新添加账号并获取密钥，这需要微信处于登录状态。此操作无法撤销。</p>
      <label className="application-lock-reset-confirm">
        <Checkbox checked={understood} disabled={busy} onChange={setUnderstood} />
        <span>我了解重置会删除已保存的密钥和账号</span>
      </label>
      {error && <SettingsNotice tone="danger">{error}</SettingsNotice>}
    </div>
  </SettingsDialog>
}
