import './settings-ui.css'

/** An on/off switch. `busy` pulses the thumb while a change is being applied. */
export function Switch({ checked, onChange, label, disabled, busy, describedBy }: {
  checked: boolean
  onChange(checked: boolean): void
  /** Accessible name, usually the row title. */
  label: string
  disabled?: boolean
  busy?: boolean
  describedBy?: string
}) {
  return <button type="button" role="switch" className="st-switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy}
    aria-busy={busy || undefined} data-busy={busy ? 'true' : undefined} disabled={disabled} onClick={() => onChange(!checked)}>
    <span className="st-switch-thumb" aria-hidden="true" />
  </button>
}
