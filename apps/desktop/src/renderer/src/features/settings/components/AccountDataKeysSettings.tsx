import type { WeFlowLiteAccount } from '../../../../../shared/bridge'
import { useEffect, useRef, useState } from 'react'
import { Copy, Eye, EyeOff } from 'lucide-react'

import type { AccountDataKeyKind } from '../../../../../shared/account-data-key'
import { accountDataKeyResponse } from '../../../../../shared/account-data-key'
import { ActionButton } from '../ui/ActionButton'
import { SettingsGroup, SettingsRow } from '../ui/SettingsGroup'
import { SettingsNotice } from '../ui/SettingsNotice'
import './account-settings.css'

const KINDS: Array<{ id: AccountDataKeyKind; label: string; hint: string }> = [
  { id: 'database', label: '数据库解密密钥', hint: '64 位十六进制字符' },
  { id: 'image_aes', label: '图片 AES 密钥', hint: '16 个字符' },
  { id: 'image_xor', label: '图片 XOR 密钥', hint: '0x00–0xFF' }
]

/**
 * The user's own database and image keys, read through the account-bound bridge on demand.
 * Values live only in this panel and are dropped on account change or when it unmounts.
 */
export function AccountDataKeysSettings({ account, accountEpoch }: { account: WeFlowLiteAccount | undefined; accountEpoch: number }) {
  const [values, setValues] = useState<Partial<Record<AccountDataKeyKind, string>>>({})
  const [visible, setVisible] = useState<Partial<Record<AccountDataKeyKind, boolean>>>({})
  const [busy, setBusy] = useState<AccountDataKeyKind | null>(null)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const active = useRef('')
  const inFlight = useRef(false)
  const mounted = useRef(false)
  const context = `${account?.id ?? ''}:${account?.handleGeneration ?? ''}:${accountEpoch}`
  active.current = context
  useEffect(() => {
    active.current = context; mounted.current = true; setValues({}); setVisible({}); setNotice(''); setError('')
    return () => { mounted.current = false; active.current = '' }
  }, [context])
  const read = async (keyKind: AccountDataKeyKind, action: 'show' | 'copy') => {
    if (!account || !account.selected || inFlight.current) return
    const expected = context
    const isCurrent = () => mounted.current && active.current === expected
    if (action === 'show' && visible[keyKind]) { setVisible(current => ({ ...current, [keyKind]: false })); return }
    inFlight.current = true; setBusy(keyKind); setError(''); setNotice('')
    try {
      const request = { accountId: account.id, accountGeneration: account.handleGeneration, keyKind }
      const result = accountDataKeyResponse(await window.weflowLite.accounts.readDataKey(request), request)
      if (!isCurrent()) return
      setValues(current => ({ ...current, [keyKind]: result.value }))
      if (action === 'show') setVisible(current => ({ ...current, [keyKind]: true }))
      else {
        try {
          await navigator.clipboard.writeText(result.value)
          if (isCurrent()) setNotice(`已复制${KINDS.find(kind => kind.id === keyKind)!.label}。`)
        } catch { if (isCurrent()) setError('复制没有成功。可以点“显示”，再手动选中密钥复制。') }
      }
    } catch (reason) {
      if (isCurrent()) {
        const code = reason instanceof Error ? reason.message.match(/(?:ACCOUNT_DATA_KEY|SETTINGS_KEY|VAULT|SECURITY_HOST)_[A-Z_]+/)?.[0] : ''
        setError(code?.includes('LOCKED') ? '请先解除应用锁，再读取自己的密钥。' : code?.includes('CHANGED') ? '账号状态已变化，请重新读取账号后再试。' : '还没有取得这个密钥，或读取、复制没有完成。请核对当前账号和本机持钥组件。')
        setValues(current => ({ ...current, [keyKind]: '' })); setVisible(current => ({ ...current, [keyKind]: false }))
      }
    } finally { inFlight.current = false; if (mounted.current) setBusy(null) }
  }
  const disabled = !account?.selected || busy !== null
  return <SettingsGroup title="查看与复制密钥" anchor="keys" description={account ? undefined : '先选择一个已经连接的账号。'}

    footer={<>{notice && <SettingsNotice tone="success">{notice}</SettingsNotice>}{error && <SettingsNotice tone="danger">{error}</SettingsNotice>}</>}>
    {KINDS.map(kind => {
      const shown = Boolean(visible[kind.id] && values[kind.id])
      return <SettingsRow key={kind.id} title={kind.label}
       description={<span className="data-key-value" data-shown={shown ? 'true' : undefined} aria-label={`${kind.label}${shown ? '' : '（已隐藏）'}`}>
          {shown ? values[kind.id] : values[kind.id] ? '•'.repeat(24) : `已隐藏 · ${kind.hint}`}
        </span>}
        control={<>
          <ActionButton size="sm" variant="ghost" busy={busy === kind.id} disabled={disabled} icon={visible[kind.id] ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            onClick={() => { void read(kind.id, 'show') }}>{visible[kind.id] ? '隐藏' : '显示'}</ActionButton>
          <ActionButton size="sm" disabled={disabled} icon={<Copy size={14} aria-hidden="true" />} onClick={() => { void read(kind.id, 'copy') }}>复制</ActionButton>
        </>} />
    })}
  </SettingsGroup>
}
