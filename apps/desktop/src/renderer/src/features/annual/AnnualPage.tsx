import { useWorkspace } from '../../app/workspace-context'
import { AnnualWorkspace } from './components/AnnualWorkspace'
import '../analytics/analytics.css'
import '../analytics/aggregate.css'
import './annual.css'

/**
 * 年度报告 and 双人报告. Mounted only while shown; finished and running
 * reports live in the query cache keyed by account epoch, so returning to the
 * page shows them again while an account switch never shows the previous
 * account's report.
 */
export function AnnualPage(_: { active: boolean }) {
  const { activeAccountId, accountEpoch, hasRemoteAccount } = useWorkspace()
  return <section className="annual-page" aria-label="年度报告">
    <AnnualWorkspace key={`${activeAccountId}:${accountEpoch}`} accountId={hasRemoteAccount ? activeAccountId : ''} accountEpoch={accountEpoch} />
  </section>
}
