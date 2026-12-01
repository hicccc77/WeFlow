import type { ReactNode } from 'react'
import { UserRound } from 'lucide-react'
import type { AccountChoice } from '../onboarding-accounts'
import type { SelectOption } from './ui/select/Select'
import { Tooltip } from './ui/tooltip/Tooltip'
import './setup.css'

function AccountAvatar({ src, small = false }: { src?: string; small?: boolean }) {
  return <span className="setup-account-avatar" data-size={small ? 'sm' : undefined}>
    {src ? <img src={src} alt="" draggable={false} /> : <UserRound size={small ? 14 : 18} aria-hidden="true" />}
  </span>
}

export function OnboardingAccountIdentity({ name, detail, avatar }: { name: string; detail?: string; avatar?: string }) {
  return <div className="setup-account-identity">
    <AccountAvatar src={avatar} />
    <span><Tooltip content={name} onlyWhenTruncated><strong>{name}</strong></Tooltip>{detail && <Tooltip content={detail} onlyWhenTruncated><small>{detail}</small></Tooltip>}</span>
  </div>
}

/** Native radios keep account selection explicit and keyboard accessible. */
export function OnboardingAccountList({ choices, value, onChange }: {
  choices: readonly AccountChoice[]
  value: string | null
  onChange(value: string): void
}) {
  return <div className="setup-account-list" role="radiogroup" aria-label="检测到的账号">
    {choices.map(choice => <label className="setup-account-choice" data-selected={value === choice.value || undefined} key={choice.value}>
      <input type="radio" name="setup-detected-account" value={choice.value} checked={value === choice.value}
        aria-label={choice.name.trim() || choice.folder || choice.value} onChange={() => onChange(choice.value)} />
      <AccountAvatar src={choice.avatar} />
      <span className="setup-account-copy"><strong>{choice.name}</strong>{choice.folder && <small>{choice.folder}</small>}</span>
      {choice.lastUsed && <span className="setup-account-time">{choice.lastUsed}</span>}
    </label>)}
  </div>
}

/** A menu row: avatar, name over folder, last-used time on the right. */
export function accountOption(choice: AccountChoice): SelectOption<string> {
  return { value: choice.value, label: choice.name, description: choice.folder, meta: choice.lastUsed, leading: <AccountAvatar src={choice.avatar} /> }
}

/** The trigger shows the chosen account the same way; any other option keeps its plain label. */
export function accountValue(choices: readonly AccountChoice[]) {
  return (selected: SelectOption<string> | undefined): ReactNode => {
    const choice = choices.find(item => item.value === selected?.value)
    return choice && <span className="setup-account-value">
      <AccountAvatar src={choice.avatar} small /><strong>{choice.name}</strong>{choice.folder && <small>{choice.folder}</small>}
    </span>
  }
}
