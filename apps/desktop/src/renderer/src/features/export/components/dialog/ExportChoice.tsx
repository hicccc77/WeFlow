import type { ReactNode } from 'react'
import { Check } from 'lucide-react'

/**
 * One large option of the export dialog: an icon, a name and a short detail. Radios
 * pick one; checkbox tiles stack the icon on top and mark their state in the corner.
 */
export function ExportChoice({ type, name, checked, onChange, icon, title, detail, tile = false }: {
  type: 'radio' | 'checkbox'; name?: string; checked: boolean; onChange(): void
  icon: ReactNode; title: string; detail?: ReactNode; tile?: boolean
}) {
  return <label className={`export-choice${tile ? ' is-tile' : ''}${checked ? ' is-selected' : ''}`}>
    <input type={type} name={name} checked={checked} onChange={onChange} />
    <span className="export-choice-icon" aria-hidden="true">{icon}</span>
    <span className="export-choice-text">
      <strong>{title}</strong>
      {detail !== undefined && <small>{detail}</small>}
    </span>
    {type === 'checkbox' && <span className="export-choice-check" aria-hidden="true"><Check size={12} strokeWidth={3} /></span>}
  </label>
}
