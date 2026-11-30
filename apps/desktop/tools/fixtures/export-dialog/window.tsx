import type { ReactNode } from 'react'
/** The native window frame alone is replaced; all dialog fields and task state are production code. */
export function PortalWindow({ title, className, children }: { title: string; className: string; children: ReactNode }) {
  return <section className={className} style={{ height: '100vh', display: 'flex', flexDirection: 'column' }} aria-label={title}>{children}</section>
}
