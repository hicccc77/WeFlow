import { useId, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import './settings-ui.css'
import { Reveal } from '../../../components/ui/motion'

/**
 * A collapsed detail, e.g. 技术详情. Unlike a native <details>, its body is not even
 * created until it is opened, so closed details never run their queries.
 */
export function SettingsDisclosure({ label, className, children }: {
  label: string
  className?: string
  children: () => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  return <div className={cn('st-disclosure', className)}>
    <button type="button" aria-expanded={open} aria-controls={open ? bodyId : undefined} onClick={() => setOpen(value => !value)}>
      <ChevronRight size={14} aria-hidden="true" />{label}
    </button>
    <Reveal open={open} id={bodyId} className="st-disclosure-body">{open ? children() : null}</Reveal>
  </div>
}
