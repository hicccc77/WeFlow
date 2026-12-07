import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronsUpDown, KeyRound, Plus, RefreshCw } from 'lucide-react'
import { ChatAvatar } from '../components/workspace/ChatAvatar'
import { usePresence } from '../components/ui/overlay/use-presence'
import { Tooltip } from '../components/ui/tooltip/Tooltip'
import { TruncatedText } from '../components/ui/tooltip/TruncatedText'
import { ImageKeyDialog } from '../features/settings/components/ImageKeyDialog'
import '../components/ui/overlay/overlay.css'
import { useWorkspace } from './workspace-context'

const ACCOUNT_STATE_LABEL = { ready: '', locked: '待连接', degraded: '连接异常' } as const

/** Compact account switcher pill in the unified top bar; opens a downward right-aligned menu. */
export function AccountMenu() {
  const {
    accounts, activeAccount, activeAccountId, hasRemoteAccount,
    switchingAccount, accountSelectionUnconfirmed, selectAccount, cacheAccountAvatar, onOpenOnboarding
  } = useWorkspace()
  const [open, setOpen] = useState(false)
  const [imageKeyRaise, setImageKeyRaise] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const presence = usePresence(open, menu)
  const placed = presence === 'measuring' || presence === 'open'
  useLayoutEffect(() => {
    if (!placed) return
    const position = () => {
      if (!trigger.current || !menu.current) return
      const anchor = trigger.current.getBoundingClientRect()
      const margin = 8
      const menuW = menu.current.offsetWidth || 240
      const left = Math.max(margin, Math.min(anchor.right - menuW, window.innerWidth - menuW - margin))
      const top = Math.min(window.innerHeight - margin, anchor.bottom + 6)
      menu.current.style.left = `${left}px`
      menu.current.style.top = `${top}px`
      menu.current.style.bottom = 'auto'
      menu.current.style.maxHeight = `${Math.max(120, Math.min(420, window.innerHeight - top - margin))}px`
    }
    position()
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    const observer = new ResizeObserver(position)
    if (trigger.current) observer.observe(trigger.current)
    return () => {
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
      observer.disconnect()
    }
  }, [placed])
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node) && !menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])
  const choose = (action: () => void) => { setOpen(false); action() }
  const status = switchingAccount ? '正在切换' : accountSelectionUnconfirmed ? '连接待确认' : hasRemoteAccount ? '' : '连接账号'
  return (
    <div className="app-account" ref={root} onKeyDown={event => {
      if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); trigger.current?.focus() }
    }}>
      {presence !== 'unmounted' && createPortal(<div ref={menu} className="app-account-menu" role="menu" aria-label="账号" data-state={presence}>
        {accounts.map(account => <button type="button" role="menuitemradio" key={account.id} aria-checked={account.id === activeAccountId}
          disabled={switchingAccount || accountSelectionUnconfirmed} onClick={() => choose(() => void selectAccount(account))}>
          <ChatAvatar key={account.profileKey} className="app-account-avatar" accountId={account.id} username={account.username} name={account.name} uri={account.avatarUri} profileKey={account.profileKey}
            onLoaded={uri => cacheAccountAvatar(account.profileKey, uri)} />
          <span className="app-account-menu-copy"><TruncatedText as="strong" text={account.name} />{ACCOUNT_STATE_LABEL[account.state] && <small>{ACCOUNT_STATE_LABEL[account.state]}</small>}</span>
        </button>)}
        {accountSelectionUnconfirmed && !switchingAccount && <button type="button" role="menuitem" onClick={() => choose(() => void selectAccount())}>
          <RefreshCw size={16} /><span className="app-account-menu-copy">刷新账号状态</span>
        </button>}
        <button type="button" role="menuitem" disabled={!activeAccountId || !hasRemoteAccount || switchingAccount}
          onClick={() => choose(() => setImageKeyRaise(value => value + 1))}>
          <KeyRound size={16} /><span className="app-account-menu-copy">图片密钥设置</span>
        </button>
        <button type="button" role="menuitem" disabled={!onOpenOnboarding || switchingAccount} onClick={() => choose(() => onOpenOnboarding?.())}>
          <Plus size={16} /><span className="app-account-menu-copy">添加账号</span>
        </button>
      </div>, document.body)}
      {imageKeyRaise > 0 && activeAccountId && <ImageKeyDialog accountId={activeAccountId} raise={imageKeyRaise} onClose={() => setImageKeyRaise(0)} />}
      <Tooltip content={status || activeAccount.name || '账号'} placement="bottom" describe={false} disabled={open}>
        <button ref={trigger} type="button" className="app-account-button" aria-haspopup="menu" aria-expanded={open}
          aria-label={['账号', activeAccount.name, status].filter(Boolean).join('：')} onClick={() => setOpen(value => !value)}>
          <ChatAvatar key={activeAccount.profileKey} className="app-account-avatar" accountId={activeAccountId} username={activeAccount.username} name={activeAccount.name} uri={activeAccount.avatarUri} profileKey={activeAccount.profileKey}
            onLoaded={uri => cacheAccountAvatar(activeAccount.profileKey, uri)} />
          <span className="app-account-copy"><strong>{activeAccount.name}</strong>{status && <small role="status">{status}</small>}</span>
          <ChevronsUpDown className="app-account-chevron" size={14} />
        </button>
      </Tooltip>
    </div>
  )
}
