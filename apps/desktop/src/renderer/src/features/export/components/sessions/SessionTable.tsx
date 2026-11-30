import { useEffect, useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from 'lucide-react'
import type { ChatExportStats } from '../../../../../../shared/chat-export-v2'
import type { WeFlowLiteConversationPage } from '../../../../../../shared/bridge'
import { ChatAvatar } from '../../../../components/workspace/ChatAvatar'
import { TruncatedText } from '../../../../components/ui/tooltip/TruncatedText'
import { EXPORT_KIND_LABELS, EXPORT_STAT_COLUMNS, exportStatValue, type ExportSessionRow, type ExportSort, type ExportSortKey } from '../../export-center-model'
import { observeConversationListPaint, type ConversationListActivation } from '../../hooks/conversation-presentation'

const ROW_HEIGHT = 54
const pad = (value: number) => String(value).padStart(2, '0')

/** The latest message's local date and time, from the counts when known, else the chat list. */
function latestTime(row: ExportSessionRow, stats: ChatExportStats | undefined): string {
  const value = Number(stats && stats.lastMessageUnixMs !== '0' ? stats.lastMessageUnixMs : row.lastActivityUnixMs ?? 0)
  if (!Number.isFinite(value) || value <= 0) return '—'
  const date = new Date(value)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * WeFlow's session table: one virtual row per conversation with its counts (once the
 * export engine can count), latest message time and a 导出 button; headers sort.
 */
export function SessionTable({ accountId, rows, selected, stats, statsLoading, sort, presentationPage, activation,
  onSort, onToggle, onToggleAll, onExport, onVisibleChange }: {
  accountId: string
  rows: readonly ExportSessionRow[]
  selected: ReadonlySet<string>
  /** null hides the count columns. */
  stats: ReadonlyMap<string, ChatExportStats> | null
  statsLoading: boolean
  sort: ExportSort
  presentationPage?: WeFlowLiteConversationPage
  activation?: ConversationListActivation
  onSort(key: ExportSortKey): void
  onToggle(id: string, shiftKey: boolean): void
  onToggleAll(): void
  onExport(row: ExportSessionRow): void
  onVisibleChange(ids: string[]): void
}) {
  const body = useRef<HTMLDivElement>(null)
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => body.current,
    getItemKey: index => rows[index].id,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: 480 }
  })
  const items = virtualizer.getVirtualItems()
  const first = items[0]?.index ?? 0
  const last = items[items.length - 1]?.index ?? -1
  const ticket = presentationPage?.presentationTicket
  const warmActivation = activation?.ticket === ticket ? activation : undefined
  const presentationRows = useMemo(() => ticket === undefined ? undefined
    : new Set(presentationPage?.items.filter(item => item.accountId === accountId).map(item => item.id)), [accountId, presentationPage, ticket])
  const lastPresentation = useRef<{ ticket: number; activation?: ConversationListActivation } | undefined>(undefined)
  useEffect(() => {
    const report = window.weflowLite.system.reportConversationPresentation
    const root = body.current
    if (!report || !root || ticket === undefined || !presentationRows?.size || last < first) return
    if (lastPresentation.current?.ticket === ticket && lastPresentation.current.activation === warmActivation) return
    let pending = false
    let disposed = false
    const unobserve = observeConversationListPaint(root, () => {
      if (pending || (lastPresentation.current?.ticket === ticket && lastPresentation.current.activation === warmActivation)) return
      pending = true
      const duration = warmActivation && performance.now() - warmActivation.startedAt
      void Promise.resolve(warmActivation?.registered).then(registered => {
        if (disposed) return false
        return report(ticket, registered ? warmActivation?.action : undefined, registered ? duration : undefined)
      }).then(accepted => {
        if (accepted && !disposed) lastPresentation.current = { ticket, activation: warmActivation }
      }).catch(() => undefined).finally(() => { pending = false })
    })
    return () => { disposed = true; unobserve() }
  }, [warmActivation, first, last, presentationRows, ticket])
  const reported = useRef('')
  useEffect(() => {
    const ids = rows.slice(first, last + 1).map(row => row.id)
    const key = ids.join('\n')
    if (key === reported.current) return
    reported.current = key
    onVisibleChange(ids)
  }, [first, last, rows, onVisibleChange])
  const chosen = rows.filter(row => selected.has(row.id)).length
  const checkAll = useRef<HTMLInputElement>(null)
  useEffect(() => { if (checkAll.current) checkAll.current.indeterminate = chosen > 0 && chosen < rows.length }, [chosen, rows.length])
  const header = (key: ExportSortKey, label: string, className?: string) => {
    const active = sort.key === key
    const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp
    return <div key={key} role="columnheader" className={className} aria-sort={active ? sort.descending ? 'descending' : 'ascending' : 'none'}>
      <button type="button" className={active ? 'is-active' : undefined} onClick={() => onSort(key)}>{label}<Icon size={14} aria-hidden="true" /></button>
    </div>
  }
  return <div className="export-table" role="table" aria-label="会话" aria-rowcount={rows.length + 1} data-stats={stats ? 'true' : undefined}>
    <div role="rowgroup">
      <div role="row" aria-rowindex={1} className="export-table-row is-head">
        <div role="columnheader" className="is-check">
          <input ref={checkAll} type="checkbox" aria-label="全选当前列表" disabled={!rows.length} checked={rows.length > 0 && chosen === rows.length} onChange={onToggleAll} />
        </div>
        {header('name', '会话')}
        {stats && EXPORT_STAT_COLUMNS.map(column => header(column.key, column.label, 'is-number'))}
        {header('recent', '最新消息时间', 'is-time')}
        <div role="columnheader" className="is-action">操作</div>
      </div>
    </div>
    <div ref={body} className="export-table-body" role="rowgroup">
      <div className="export-table-canvas" style={{ height: virtualizer.getTotalSize() }}>
        {items.map(item => {
          const row = rows[item.index]
          const rowStats = stats?.get(row.id)
          const checked = selected.has(row.id)
          return <div key={item.key} role="row" aria-rowindex={item.index + 2} aria-selected={checked} className="export-table-row"
            data-conversation-presentation-row={presentationRows?.has(row.id) || undefined}
            style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}>
            <div role="cell" className="is-check"><input id={`export-row-${item.index}`} type="checkbox" aria-label={`选择 ${row.name}`} checked={checked}
              onChange={event => onToggle(row.id, 'shiftKey' in event.nativeEvent && event.nativeEvent.shiftKey === true)} /></div>
            <div role="cell" className="is-name">
              <ChatAvatar className="export-table-avatar" accountId={accountId} username={row.id} uri={row.avatarUri} name={row.name} />
              <label htmlFor={`export-row-${item.index}`}><TruncatedText as="strong" text={row.name} /><small className="export-kind-tag">{EXPORT_KIND_LABELS[row.kind]}</small></label>
            </div>
            {stats && EXPORT_STAT_COLUMNS.map(column => {
              const value = exportStatValue(rowStats, column.key)
              const cls = `is-number${column.key === 'total' ? ' is-total' : ''}${value === 0 ? ' is-zero' : ''}`
              return <div key={column.key} role="cell" className={cls}>
                {value !== undefined ? value.toLocaleString('zh-CN') : statsLoading ? <span className="export-table-pending" aria-label="正在统计" /> : '—'}
              </div>
            })}
            <div role="cell" className="is-time">{latestTime(row, rowStats)}</div>
            <div role="cell" className="is-action">
              <button type="button" aria-label={`导出 ${row.name}`} onClick={() => onExport(row)}><Download size={14} aria-hidden="true" />导出</button>
            </div>
          </div>
        })}
      </div>
    </div>
  </div>
}
