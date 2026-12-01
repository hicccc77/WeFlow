import { useId } from 'react'
import { Check, HardDrive } from 'lucide-react'
import './onboarding-privacy-consent.css'

/** A native input keeps the permission switch explicit and keyboard accessible. */
export function OnboardingPrivacyConsent({ checked, disabled, onChange }: {
  checked: boolean
  disabled: boolean
  onChange(checked: boolean): void
}) {
  const id = useId()
  return <label className="setup-consent">
    <span className="setup-consent-device" aria-hidden="true"><HardDrive size={21} strokeWidth={1.6} /></span>
    <span className="setup-consent-copy">
      <span className="setup-consent-title" id={`${id}-title`}>允许读取本机微信数据</span>
      <span className="setup-consent-description" id={`${id}-description`}>开启后查找本机账号与数据目录。</span>
    </span>
    <input type="checkbox" role="switch" checked={checked} disabled={disabled}
      aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`}
      onChange={event => onChange(event.target.checked)} />
    <span className="setup-consent-switch" aria-hidden="true">
      <span className="setup-consent-thumb"><Check size={12} strokeWidth={2.5} /></span>
    </span>
  </label>
}
