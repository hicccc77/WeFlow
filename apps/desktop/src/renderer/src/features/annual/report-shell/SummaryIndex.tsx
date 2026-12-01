import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import type { SummaryLine } from './report-format'
import { ReportPerson } from './ReportPerson'

/**
 * The closing chapter's index: one dotted-leader line per finding (label · value), two
 * columns on a wide page. A line about someone shows that person before the value.
 */
export function SummaryIndex({ accountId, label, lines }: { accountId: string; label: string; lines: readonly SummaryLine[] }) {
  if (!lines.length) return null
  return <ul className="report-summary" aria-label={label}>
    {lines.map(line => <li key={line.label} className="ui-leaders">
      <TruncatedText className="report-summary-label" text={line.label} />
      <span className="ui-leader" aria-hidden="true" />
      <span className="report-summary-value">
        {line.person && <ReportPerson accountId={accountId} username={line.person.conversationId} reportedName={line.person.displayName} size="xs" />}
        <span className="report-summary-figure">{line.value}</span>
      </span>
    </li>)}
  </ul>
}
