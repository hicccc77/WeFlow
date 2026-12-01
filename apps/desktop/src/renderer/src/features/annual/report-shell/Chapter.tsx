import { useContext, type ReactNode } from 'react'
import { InfoHint } from '../../../components/ui/tooltip/InfoHint'
import type { ReportAccent } from './report-format'
import { ChapterFolioContext } from './chapter-context'

export type ChapterMeta = { id: string; title: string }

export const chapterDomId = (id: string) => `report-chapter-${id}`

/**
 * A report scene or a subsection inside one. Only scenes participate in navigation and export.
 */
export function Chapter({ id, index, title, question, hint, accent = 'quantity', headline, lead, children }: {
  id: string
  /** Omit for a subsection that belongs to its enclosing scene. */
  index?: number
  title: string
  question: string
  /** How the chapter counts, behind an "i" titled 怎么算的. */
  hint?: string
  accent?: ReportAccent
  headline?: ReactNode
  lead?: ReactNode
  children?: ReactNode
}) {
  const folio = useContext(ChapterFolioContext)
  const domId = chapterDomId(id)
  const Heading = index === undefined ? 'h3' : 'h2'
  return <section className="report-chapter" id={domId} data-report-chapter={index !== undefined ? id : undefined} data-accent={accent}
    aria-labelledby={`${domId}-question`}>
    <div className="report-chapter-kicker">
      <span>{title}</span>
      {hint && <InfoHint label={title} title="怎么算的">{hint}</InfoHint>}
    </div>
    <Heading id={`${domId}-question`} tabIndex={-1}>{question}</Heading>
    {headline && <div className="report-chapter-headline">{headline}</div>}
    {lead && <div className="report-chapter-lead">{lead}</div>}
    {children && <div className="report-chapter-visual">{children}</div>}
    {folio.title && index !== undefined && <p className="report-chapter-folio" aria-hidden="true">{folio.title} · {index + 1} / {folio.total}</p>}
  </section>
}

/**
 * A headline value with its unit set small beside it and a label underneath. `mega` for
 * counts and percents, `large` for text-like values (a time slot, a date), `figure` for
 * values set beside others.
 */
export function Figure({ value, unit, label, size = 'mega' }: { value: string; unit?: string; label?: string; size?: 'mega' | 'large' | 'figure' }) {
  return <p className="report-figure" data-size={size}>
    <span className="report-figure-value"><strong>{value}</strong>{unit && <span className="report-figure-unit">{unit}</span>}</span>
    {label && <small>{label}</small>}
  </p>
}

/** A short honest line in place of a value the report does not have. */
export function Missing({ children }: { children: ReactNode }) {
  return <p className="report-missing">{children}</p>
}
