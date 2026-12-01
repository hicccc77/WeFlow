import { Presence } from '../../../components/ui/motion'
import { type ReportPeriod } from '../report-period'
import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'

import { ConnectAccountButton } from '../../../components/workspace/ConnectAccountButton'
import { EmptyState } from '../../../components/ui/empty-state'
import { Masthead } from '../../../components/ui/masthead'
import { AnnualReportView } from '../annual-report/AnnualReportView'
import { annualViewStateOptions, backView, DEFAULT_ANNUAL_VIEW, dualView, withPeriod, type AnnualViewState } from '../annual-view-state'
import { DualReportView } from '../dual-report/DualReportView'
import { AnnualHome } from '../home/AnnualHome'
import { AnnualSettings } from '../home/AnnualSettings'
import { useReportYears } from '../hooks/use-report-years'
import { FriendPicker } from '../picker/FriendPicker'
import { effectivePeriod } from '../report-period'
import { ReportUpgradeState } from '../report-shell/ReportRunStatus'

const aggregateSupported = () => {
  const api = window.weflowLite.analysis?.aggregate
  return typeof api?.start === 'function' && typeof api.watch === 'function' && typeof api.cancel === 'function'
}

/**
 * One account's 年度报告 page, following WeFlow: two cards on the home view, the
 * 双人报告 friend picker, and the reports, which open over the whole window. Where
 * the user is and each card's year are remembered per account for the app session.
 */
export function AnnualWorkspace({ accountId, accountEpoch }: { accountId: string; accountEpoch: number }) {
  const client = useQueryClient()
  const options = annualViewStateOptions(accountId)
  const { data: state } = useQuery(options)
  const update = useCallback((change: (current: AnnualViewState) => AnnualViewState) => {
    client.setQueryData<AnnualViewState>(annualViewStateOptions(accountId).queryKey, current => change(current ?? DEFAULT_ANNUAL_VIEW))
  }, [client, accountId])
  const years = useReportYears({ accountId, accountEpoch })
  if (!accountId || !aggregateSupported()) return <>
    <AnnualHeader />
    {!accountId
      ? <EmptyState title="请先连接账号" action={<ConnectAccountButton />} description="连接微信账号后即可生成年度报告和双人报告。" />
      : <ReportUpgradeState />}
  </>
  const { view } = state
  const setPeriod = (period: ReportPeriod) => update(current => ({ ...current, view: withPeriod(current.view, period) }))
  const back = () => update(current => ({ ...current, view: backView(current.view) }))
  const annualPeriod = effectivePeriod(state.annualPeriod, years.years)
  const dualPeriod = effectivePeriod(state.dualPeriod, years.years)
  // A report covers the whole window; what opened it stays mounted underneath (inert), so
  // closing returns to the same cards, or the same friend list with its search and scroll.
  const pickerPeriod = view.kind === 'picker' ? view.period : view.kind === 'dual' ? view.pickerPeriod : null
  return <>
    {pickerPeriod !== null
      ? <FriendPicker accountId={accountId} accountEpoch={accountEpoch} period={pickerPeriod} years={years.years}
        counts={years.counts} onPeriodChange={setPeriod} onBack={back}
        onPick={(conversationId, displayName) => update(current => ({ ...current, view: dualView(current.view, conversationId, displayName) }))} />
      : <>
        <AnnualHeader />
        <div className="annual-scroll annual-home-page">
          <AnnualHome years={years} annualPeriod={annualPeriod} dualPeriod={dualPeriod}
            onAnnualPeriod={period => update(current => ({ ...current, annualPeriod: period }))}
            onDualPeriod={period => update(current => ({ ...current, dualPeriod: period }))}
            onOpenAnnual={period => update(current => ({ ...current, annualPeriod: period, view: { kind: 'annual', period } }))}
            onOpenPicker={period => update(current => ({ ...current, dualPeriod: period, view: { kind: 'picker', period } }))} />
        </div>
      </>}
    <Presence>{view.kind === 'annual' && <AnnualReportView accountId={accountId} accountEpoch={accountEpoch} period={view.period} years={years.years}
      counts={years.counts} onPeriodChange={setPeriod} onClose={back} />}</Presence>
    <Presence>{view.kind === 'dual' && <DualReportView key={view.conversationId} accountId={accountId} accountEpoch={accountEpoch}
      conversationId={view.conversationId} displayName={view.displayName} period={view.period} years={years.years}
      onPeriodChange={setPeriod} onClose={back} />}</Presence>
  </>
}

/** WeFlow says "包含所有会话"; the report covers private chats only, so the masthead's hint says so. */
function AnnualHeader() {
  return <Masthead title="年度报告" actions={<AnnualSettings />} />
}
