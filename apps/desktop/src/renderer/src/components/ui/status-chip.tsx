import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { StatusTone } from './status-tone'
import './ui.css'

export type { StatusTone }

/** Small inline state label, e.g. "运行中" next to a settings card title. */
export function StatusChip({ tone = 'neutral', children, className }: { tone?: StatusTone; children: ReactNode; className?: string }) {
  return <span className={cn('ui-status-chip', className)} data-tone={tone}>{children}</span>
}
