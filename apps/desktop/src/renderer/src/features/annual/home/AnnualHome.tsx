import type { ReactNode } from 'react'
import type { ReportYears } from '../hooks/use-report-years'
import { type ReportPeriod } from '../report-period'

import { LoaderCircle, Sparkles, Users } from 'lucide-react'

import { FIRST_REPORT_YEAR, generateLabel } from '../report-period'
import { YearRibbon } from './YearRibbon'

const YEARS_LOADING = '正在查找有聊天记录的年份…'

/**
 * WeFlow's 年度报告 home: one panel for the account-wide report and one for a 双人报告,
 * each with its own period on a ribbon of years and their message counts.
 * Both panels show the years note; one always-mounted status line announces the search once.
 */
export function AnnualHome({ years, annualPeriod, dualPeriod, onAnnualPeriod, onDualPeriod, onOpenAnnual, onOpenPicker }: {
  years: ReportYears
  annualPeriod: ReportPeriod
  dualPeriod: ReportPeriod
  onAnnualPeriod(period: ReportPeriod): void
  onDualPeriod(period: ReportPeriod): void
  onOpenAnnual(period: ReportPeriod): void
  onOpenPicker(period: ReportPeriod): void
}) {
  return <div className="annual-home">
    <ReportSection id="annual-card-annual" title="总年度报告" description="回顾你和所有好友的私聊"
      period={<>
        <YearRibbon label="年度报告的时间范围" years={years.years} counts={years.counts} value={annualPeriod} onChange={onAnnualPeriod} />
        <YearsNote years={years} />
      </>}
      action={<button type="button" className="analytics-button is-primary annual-card-action" onClick={() => onOpenAnnual(annualPeriod)}>
        <Sparkles size={16} aria-hidden="true" />{generateLabel(annualPeriod)}
      </button>} />
    <ReportSection id="annual-card-dual" title="双人年度报告" description="选择一位好友，回顾你们的私聊"
      period={<>
        <YearRibbon label="双人报告的时间范围" years={years.years} counts={years.counts} value={dualPeriod} onChange={onDualPeriod} />
        <YearsNote years={years} />
      </>}
      action={<button type="button" className="analytics-button is-primary annual-card-action" onClick={() => onOpenPicker(dualPeriod)}>
        <Users size={16} aria-hidden="true" />选择好友
      </button>} />
    <p className="ui-visually-hidden" role="status">{years.status === 'loading' ? YEARS_LOADING : ''}</p>
  </div>
}

function ReportSection({ id, title, description, period, action }: {
  id: string
  title: string
  description: string
  period: ReactNode
  action: ReactNode
}) {
  return <section className="annual-report-option" aria-labelledby={id}>

    <header>
      <h2 id={id}>{title}</h2>
      <p>{description}</p>
    </header>
    <div className="annual-card-period">{period}</div>
    <div className="annual-card-actions">{action}</div>
  </section>
}

/** The panel's note on the years; it is no live region, the home's single status line speaks for both panels. */
function YearsNote({ years }: { years: ReportYears }) {
  if (years.status === 'loading') return <p className="analytics-hint annual-years-note"><LoaderCircle className="spin" size={14} aria-hidden="true" />{YEARS_LOADING}</p>
  if (years.status === 'fallback') return <p className="analytics-hint annual-years-note">
    没能读取到有聊天记录的年份，先列出 {FIRST_REPORT_YEAR} 年至今的每一年。
    <button type="button" className="annual-link-button" onClick={years.retry}>重新查找</button>
  </p>
  if (years.status === 'canceled') return <p className="analytics-hint annual-years-note">
    已停止查找有聊天记录的年份。
    <button type="button" className="annual-link-button" onClick={years.retry}>重新查找</button>
  </p>
  if (!years.years.length) return <p className="analytics-hint annual-years-note">没有找到私聊记录。</p>
  return null
}
