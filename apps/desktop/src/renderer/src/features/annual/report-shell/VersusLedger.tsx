import { TruncatedText } from '../../../components/ui/tooltip/TruncatedText'
import { formatNumber } from './report-format'

export type VersusLedgerRow = { label: string; unit: string; mine: number; peer: number }

/** "聊天数据：消息 你 5,201 条、阿甲 7,100 条；字数 …" — the ledger read as one sentence. */
const versusSummary = (title: string, peerName: string, rows: readonly VersusLedgerRow[]) =>
  `${title}：${rows.map(row => `${row.label} 你 ${formatNumber(row.mine)} ${row.unit}、${peerName} ${formatNumber(row.peer)} ${row.unit}`).join('；')}`

/** A bar's share of its row (each row has its own scale); a non-zero value stays visible. */
const barWidth = (value: number, row: VersusLedgerRow) => {
  const max = Math.max(row.mine, row.peer)
  return max > 0 && value > 0 ? Math.max(2, Math.round(value / max * 1000) / 10) : 0
}

/**
 * 你 vs TA, one row per measure: my bar grows leftwards from the centre label in the
 * quantity ink, the friend's rightwards in the people ink, with both values printed.
 */
export function VersusLedger({ title, peerName, rows }: { title: string; peerName: string; rows: readonly VersusLedgerRow[] }) {
  if (!rows.length) return null
  return <figure className="report-versus" role="img" aria-label={versusSummary(title, peerName, rows)}>
    <div className="report-versus-head" aria-hidden="true">
      <span className="report-versus-name" data-side="mine">你</span>
      <span />
      <span className="report-versus-name"><TruncatedText text={peerName} /></span>
    </div>
    {rows.map(row => <div key={row.label} className="report-versus-row" aria-hidden="true">
      <span className="report-versus-side" data-side="mine">
        <span className="report-versus-track"><span className="report-versus-bar" style={{ width: `${barWidth(row.mine, row)}%` }} /></span>
        <strong>{formatNumber(row.mine)}</strong>
      </span>
      <span className="report-versus-label">{row.label}<small>（{row.unit}）</small></span>
      <span className="report-versus-side" data-side="peer">
        <strong>{formatNumber(row.peer)}</strong>
        <span className="report-versus-track"><span className="report-versus-bar" style={{ width: `${barWidth(row.peer, row)}%` }} /></span>
      </span>
    </div>)}
  </figure>
}
